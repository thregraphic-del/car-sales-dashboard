// "Add" box: understand pasted input (word lists, `word = معنى`, notes,
// paragraphs) and save the items the learner keeps — never duplicating.
//   preview()  — instant: parsing + your words + offline dictionary
//   enrich()   — optional AI completion of missing details, ≤ 10 rows per call
//   save()     — explicit save of the rows the learner kept
import { config } from '../config.js';
import { enrichWithAi, dictionaryDetails } from './extractor.js';
import { aiAvailable, AiError, OFFLINE_MESSAGE, unavailableMessage } from './ai.js';
import { parseInput } from './parse-input.js';
import { analyzeText, isArabicText } from './sources.js';
import { matchKey, quickTier, sentenceKey, singularCandidates, sameArabicMeaning, BASIC_WORDS } from '../../public/js/shared/text.js';
import { findVocabulary, upsertVocabulary, addExample, examplesOf, newVocabRow } from '../data/vocabulary.js';
import { userStateFor, saveWord } from '../data/words.js';
import { sourceView, saveSource } from '../data/sources.js';
import { driver, all, tx, bulkInsert } from '../db/index.js';

export const ENRICH_BATCH = 10;
const needsDetails = (r) => !r.arabic || !r.level || !r.simple_english;

async function previewRow(it, userId) {
  const typed = it.term;
  const existing = await findVocabulary(it.term);
  const state = existing ? await userStateFor(userId, existing.id) : { state: null };
  let dict = existing ? null : dictionaryDetails(it.term);
  if (!existing && !dict && !it.term.includes(' ')) {
    // "reports" → "report": use the singular when we know it.
    for (const c of singularCandidates(it.term)) {
      dict = dictionaryDetails(c);
      if (dict) break;
      if (BASIC_WORDS.has(c)) {
        it.term = c;
        break;
      }
    }
  }
  const base = existing || dict || {};
  const knownExamples = existing ? new Set((await examplesOf(existing.id, userId)).map((e) => sentenceKey(e.sentence))) : new Set();
  const newExamples = it.examples.filter((e) => !knownExamples.has(sentenceKey(e.sentence)));
  const newInfo = [];
  if (state.state === 'saved') {
    if (newExamples.length) newInfo.push('example');
    if (it.arabic && !sameArabicMeaning(it.arabic, state.user_arabic || base.arabic)) newInfo.push('meaning');
  }
  const row = {
    input: typed,
    term: existing?.term || dict?.term || it.term,
    vocabulary_id: existing?.id || null,
    status: state.state === 'saved' ? 'saved' : existing ? 'known' : 'new',
    new_info: newInfo,
    arabic: it.arabic || base.arabic || null,
    meaning_from: it.arabic ? 'you' : base.arabic ? (existing ? 'saved' : 'dictionary') : null,
    level: base.level || null,
    part_of_speech: it.pos || base.part_of_speech || null,
    item_type: base.item_type || (it.term.includes(' ') ? 'expression' : 'word'),
    simple_english: it.simple_english || base.simple_english || null,
    pronunciation: base.pronunciation || null,
    topic: base.topic || null,
    band: base.band || null,
    examples: it.examples,
    tier: quickTier(it.term),
    recognized: !!(existing || dict || quickTier(it.term)),
  };
  // Low confidence is shown, never hidden behind invented data.
  if (!row.recognized && !row.arabic) row.unsure = true;
  return row;
}

/** Understand pasted input: listed words plus running text (which becomes a readable source). */
export async function preview(text, userId, { defer = false } = {}) {
  const parsed = parseInput(text);
  const rows = [];
  for (const it of parsed.items) rows.push(await previewRow(it, userId));
  let source = null;
  // an Arabic text (no English words list): it is translated to English and kept as a text to learn from
  const arabicText = !parsed.items.length && !parsed.passage && isArabicText(text) && text.trim().split(/\s+/).length >= 6;
  // a list of 3+ words is kept as a text too (its words are the list)
  const isText = arabicText || (parsed.passage && parsed.passage.split(/\s+/).length >= 6) || parsed.items.length >= 3;
  // deferred: the words are shown now and the text is kept by a second request (importText)
  const textPending = defer && isText;
  if (isText && !defer) {
    const { source_id } = await analyzeText(arabicText ? text : parsed.passage, userId);
    const view = await sourceView(source_id, userId);
    source = { id: source_id, title: view.source.title, items: view.items.length };
  }
  const pending = rows.filter(needsDetails).length;
  return {
    items: rows,
    source,
    text_pending: textPending,
    unclear: arabicText ? [] : parsed.unclear,
    ai: aiAvailable(),
    needs_ai: aiAvailable() ? pending : 0,
    enrich_batch: ENRICH_BATCH,
    ai_error: pending && !aiAvailable() ? unavailableMessage() : null,
  };
}

/**
 * Keep a pasted text in «نصوصي». A list of words is kept as it is: its lines are the text and
 * its words (with the meanings given) are the word list — no AI. Anything else goes through the
 * usual text analysis.
 */
export async function keepText(text, userId) {
  const parsed = parseInput(text);
  if (parsed.items.length < 3 || parsed.passage) {
    const { source_id } = await analyzeText(text, userId);
    return source_id;
  }
  const rowsText = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const lines = rowsText.map((t, idx) => ({ idx, start: null, text: t }));
  const items = parsed.items.map((it) => {
    const low = String(it.term).toLowerCase();
    const line = Math.max(0, lines.findIndex((l) => l.text.toLowerCase().includes(low)));
    return {
      term: String(it.term).slice(0, 120),
      arabic: it.meaning_from === 'you' ? null : (it.arabic || null),
      part_of_speech: it.part_of_speech || null,
      level: it.level || null,
      item_type: it.item_type || 'word',
      origin: 'user',
      line,
    };
  });
  const title = `${rowsText[0].slice(0, 50)}${rowsText[0].length > 50 ? '…' : ''}`;
  const wordCount = rowsText.join(' ').split(/\s+/).length;
  return saveSource({ kind: 'text', title, url: null, transcript_source: 'text', extractor: 'list', word_count: wordCount }, lines, items, userId);
}

/** Complete missing details of up to ENRICH_BATCH preview rows with AI. */
export async function enrich(rows) {
  const list = (Array.isArray(rows) ? rows : []).slice(0, ENRICH_BATCH);
  const missing = list.filter(needsDetails);
  if (!missing.length) return { items: list, ai_error: null };
  if (!aiAvailable()) return { items: list, ai_error: unavailableMessage() };
  let map;
  try {
    map = await enrichWithAi(missing.map((r) => ({ term: r.input, arabic: r.meaning_from === 'you' ? r.arabic : null, example: r.examples?.[0]?.sentence })));
  } catch (err) {
    if (!(err instanceof AiError)) throw err;
    return { items: list, ai_error: err.message };
  }
  for (const r of missing) {
    const ai = map.get(r.input);
    if (!ai) continue;
    if (!ai.recognized) {
      r.recognized = false;
      r.unsure = true;
      continue;
    }
    r.recognized = true;
    r.unsure = false;
    r.term = r.vocabulary_id ? r.term : ai.term || r.term;
    r.arabic = r.arabic || ai.arabic || null;
    if (!r.meaning_from && ai.arabic) r.meaning_from = 'ai';
    r.level = r.level || ai.level;
    r.part_of_speech = r.part_of_speech || ai.part_of_speech;
    r.item_type = ai.item_type || r.item_type;
    r.simple_english = r.simple_english || ai.simple_english || null;
    r.pronunciation = r.pronunciation || ai.pronunciation || null;
    r.band = ai.band;
    r.topic = ai.topic;
    r.easy_example = ai.easy_example;
    r.easy_example_arabic = ai.easy_example_arabic;
    if (r.examples?.[0] && !r.examples[0].arabic && ai.example_arabic) r.examples[0].arabic = ai.example_arabic;
  }
  return { items: list, ai_error: null };
}

/**
 * Save the items the learner kept. Existing words are never duplicated:
 * new examples / their own meaning are added to the existing record.
 * @returns {Promise<Array<{term, result: 'added'|'updated'|'unchanged', uv_id}>>}
 */
export async function save(items, { groupIds = [] } = {}, userId) {
  // one copy of each word per batch (the same word twice would race itself)
  const seen = new Set();
  const list = [];
  for (const it of items.slice(0, config.limits.importItems)) {
    const key = it?.term && matchKey(it.term);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    list.push(it);
  }
  // Brand-new words are saved in bulk (a few statements for the whole batch). If the bulk
  // step fails it is rolled back, and those words go through the one-by-one path below.
  let bulk = { results: [], done: new Set() };
  if (!groupIds.length) {
    try {
      const fresh = await freshWords(list);
      if (fresh.length) bulk = await tx(() => saveNewBulk(fresh, userId));
    } catch { bulk = { results: [], done: new Set() }; }
  }
  const rest = list.filter((it) => !bulk.done.has(it));
  // Everything else: a few words side by side (the pool allows that on Postgres).
  const width = (await driver()).concurrency || 1;
  const out = new Array(rest.length);
  let next = 0;
  const worker = async () => {
    while (next < rest.length) {
      const i = next;
      next += 1;
      try { out[i] = await saveOne(rest[i], groupIds, userId); } catch { out[i] = null; }
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  return [...bulk.results, ...out.filter(Boolean)];
}

// Words that could be an inflection or a phrase keep the careful one-by-one path.
const MAYBE_INFLECTED = /(s|ed|ing|er|or|ion|ment|ance|ence|al|ness|ly|ous)$|\s/;

/** Words whose exact spelling is not in the shared dictionary yet and that need no simple-form lookup. */
async function freshWords(list) {
  const pick = list.filter((it) => {
    const t = String(it.term).trim().toLowerCase();
    return !MAYBE_INFLECTED.test(t) && !matchKey(it.term).includes(' ');
  });
  if (!pick.length) return [];
  const keys = pick.map((it) => matchKey(it.term));
  const found = new Set((await all(
    `SELECT match_key FROM vocabulary WHERE match_key IN (${keys.map(() => '?').join(',')})`, ...keys,
  )).map((r) => r.match_key));
  return pick.filter((_, i) => !found.has(keys[i]));
}

/** Insert rows in steps of 100 and return what the database gave back (RETURNING). */
async function insertReturning(table, cols, rows, ret) {
  const out = [];
  for (let i = 0; i < rows.length; i += 100) {
    const part = rows.slice(i, i + 100);
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES ${part.map(() => `(${cols.map(() => '?').join(',')})`).join(',')} ON CONFLICT DO NOTHING RETURNING ${ret}`;
    out.push(...await all(sql, ...part.flatMap((r) => cols.map((c) => r[c]))));
  }
  return out;
}

async function saveNewBulk(items, userId) {
  const rows = items.map((it) => newVocabRow(it));
  const vCols = Object.keys(rows[0]);
  const vocabId = new Map(); // match_key → id
  for (const r of await insertReturning('vocabulary', vCols, rows, 'id, match_key')) vocabId.set(r.match_key, Number(r.id));
  // a word another request created at the same moment is left for the one-by-one path
  const made = items.filter((it) => vocabId.has(matchKey(it.term)));
  const exRows = [];
  for (const it of made) {
    const vid = vocabId.get(matchKey(it.term));
    const seenSentence = new Set();
    for (const ex of (it.examples || []).slice(0, 10)) {
      const s = String(ex?.sentence || '').trim();
      const k = s && sentenceKey(s);
      if (!k || seenSentence.has(k)) continue;
      seenSentence.add(k);
      exRows.push({ vocabulary_id: vid, kind: 'user', sentence: s, sentence_key: k, arabic: ex.arabic || null, user_id: userId });
    }
    const easy = String(it.easy_example || '').trim();
    if (easy) exRows.push({ vocabulary_id: vid, kind: 'easy', sentence: easy, sentence_key: sentenceKey(easy), arabic: it.easy_example_arabic || null, user_id: null });
  }
  await bulkInsert('examples', ['vocabulary_id', 'kind', 'sentence', 'sentence_key', 'arabic', 'user_id'], exRows, { chunk: 100, conflict: 'ON CONFLICT DO NOTHING' });
  const now = new Date().toISOString();
  const uvRows = made.map((it) => ({
    user_id: userId,
    vocabulary_id: vocabId.get(matchKey(it.term)),
    occurrence_id: null,
    source_id: null,
    state: 'saved',
    // the learner's own meaning is private, as in saveWord
    user_arabic: it.meaning_from === 'you' && it.arabic ? it.arabic : null,
    saved_at: now,
  }));
  const uvIds = new Map();
  for (const r of await insertReturning('user_vocabulary', Object.keys(uvRows[0] || {}), uvRows, 'id, vocabulary_id')) uvIds.set(Number(r.vocabulary_id), Number(r.id));
  const results = made.map((it) => ({ term: it.term, result: 'added', uv_id: uvIds.get(vocabId.get(matchKey(it.term))) ?? null, created: true }));
  return { results, done: new Set(made) };
}

async function saveOne(it, groupIds, userId) {
    const before = await findVocabulary(it.term);
    const stateBefore = before ? await userStateFor(userId, before.id) : { state: null };
    const { id: vocabId, created } = await upsertVocabulary({
      term: String(it.term).slice(0, 120),
      item_type: it.item_type,
      part_of_speech: it.part_of_speech,
      level: it.level,
      band: it.band,
      pronunciation: it.pronunciation,
      // The learner's own meaning is private (user_arabic); the shared dictionary
      // only takes meanings from the dictionary or AI.
      arabic: it.meaning_from === 'you' ? null : it.arabic,
      simple_english: it.simple_english,
      topic: it.topic,
      easy_example: it.easy_example,
      easy_example_arabic: it.easy_example_arabic,
      origin: it.meaning_from === 'ai' ? 'ai' : it.meaning_from === 'dictionary' ? 'dictionary' : 'user',
    });
    let addedExample = false;
    for (const ex of (it.examples || []).slice(0, 10)) addedExample = (await addExample(vocabId, ex.sentence, ex.arabic, 'user', userId)) || addedExample;
    const userArabic = it.meaning_from === 'you' && it.arabic && !sameArabicMeaning(it.arabic, before?.arabic) ? it.arabic : null;
    const hadUserArabic = stateBefore.user_arabic;
    const groupsBefore = new Set(stateBefore.groups || []);
    const { uv_id, already } = await saveWord(userId, vocabId, { userArabic, groupIds });
    const joinedGroup = groupIds.some((g) => !groupsBefore.has(Number(g)));
    let result = 'added';
    if (already) result = addedExample || (userArabic && !hadUserArabic) || joinedGroup ? 'updated' : 'unchanged';
    return { term: it.term, result, uv_id, created };
}
