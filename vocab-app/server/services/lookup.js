// Explaining a word the learner clicked:
//   1. their words / the database   2. offline dictionary   3. OpenRouter —
//   only when the dictionary can't give enough (unknown word, missing
//   fields), or when the learner asks for the meaning in this exact sentence.
// AI answers are cached (ai_cache + vocabulary + occurrence), so a word in a
// given sentence is only ever sent once.
import { simplestVocab } from '../data/simplest.js';
import { get } from '../db/index.js';
import { lookupWithAi, dictionaryDetails } from './extractor.js';
import { aiConfigured, aiAvailable, AiError, OFFLINE_MESSAGE } from './ai.js';
import { matchKey, lemmaCandidates, quickTier } from '../../public/js/shared/text.js';
import { findVocabulary, upsertVocabulary, vocabularyPublic, getVocabulary, examplesOf } from '../data/vocabulary.js';
import { occurrenceFor, getLine } from '../data/sources.js';
import { userStateFor } from '../data/words.js';
import { lemmaOf } from './dictionary.js';

const inFlight = new Map(); // same click twice → one AI call
const checkFailedAt = new Map(); // word id → when its meaning check failed (not tried again for 10 minutes)

const complete = (v) => !!(v && v.arabic && v.simple_english && v.level && v.part_of_speech);

export async function lookup({ line_id, word, vocabulary_id, context = false }, userId) {
  const line = line_id ? await getLine(line_id, userId) : null; // only the learner's own transcripts
  const sentence = line?.text || '';
  let vocab = vocabulary_id ? await getVocabulary(vocabulary_id) : null;
  const tier = word ? quickTier(word) : null;

  if (!vocab && word) {
    // The word itself, then its dictionary form from the built-in dictionary (went → go),
    // then the usual spelling rules (decided → decide).
    vocab = await findVocabulary(word);
    if (!vocab) {
      const lemma = await lemmaOf(word);
      if (lemma) vocab = await findVocabulary(lemma);
    }
    for (const c of vocab ? [] : lemmaCandidates(word)) {
      vocab = await findVocabulary(c);
      if (vocab) break;
    }
    // a noun made from a verb is shown (and saved) as the short verb: decision → decide
    if (vocab && vocab.item_type !== 'expression') {
      const base = await simplestVocab(vocab).catch(() => null);
      if (base?.id) vocab = (await getVocabulary(base.id)) || vocab;
    }
  }
  if (!vocab && word) {
    for (const c of lemmaCandidates(word)) {
      const d = dictionaryDetails(c);
      if (d) {
        vocab = await getVocabulary((await upsertVocabulary({ ...d, origin: 'dictionary' })).id);
        break;
      }
    }
  }
  if (vocab && !complete(vocab)) {
    const d = dictionaryDetails(vocab.term); // fill gaps offline first
    if (d) {
      await upsertVocabulary({ ...d, term: vocab.term });
      vocab = await getVocabulary(vocab.id);
    }
  }

  let occurrence = vocab && line ? await occurrenceFor(vocab.id, line.id, userId) : null;
  const needsAi = line && aiConfigured() && tier !== 'function'
    && (!vocab || !complete(vocab) || (context && !occurrence?.contextual_meaning));
  let aiError = null;
  let aiRan = false; // the word was just made by the AI in this click (with the strict prompt)

  if (needsAi && (word || vocab)) {
    const asked = word || vocab.term;
    const key = `${line.id}:${matchKey(asked)}`;
    try {
      if (!inFlight.has(key)) inFlight.set(key, lookupWithAi({ word: asked, sentence }).finally(() => inFlight.delete(key)));
      const ai = await inFlight.get(key);
      aiRan = true;
      const { id } = await upsertVocabulary(ai); // fills gaps only, never overwrites
      vocab = await getVocabulary(id);
      occurrence = await occurrenceFor(vocab.id, line.id, userId, { contextual_meaning: ai.contextual_meaning, sentence_ar: ai.sentence_arabic, context_note: ai.context_note });
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      aiError = err.message;
    }
  }

  // the careful meaning check, once per word (shared): the meanings the learner sees are checked, not just generated.
  // It never holds the click for long: after 7 s the answer goes out as it is and the check finishes by itself.
  // (words just made by the AI in this click are checked right after they are saved; the built-in dictionary is checked in the background pass)
  if (vocab && !vocab.meaning_checked && vocab.origin === 'ai' && !aiRan && line && aiAvailable() && tier !== 'function' && Date.now() - (checkFailedAt.get(vocab.id) || 0) > 600000) {
    try {
      const { ensureMeanings } = await import('./dictionary.js');
      const done = ensureMeanings([vocab.id], userId, { limit: 1 });
      await Promise.race([done, new Promise((res) => setTimeout(res, 7000))]);
      done.catch(() => checkFailedAt.set(vocab.id, Date.now()));
      vocab = (await getVocabulary(vocab.id)) || vocab;
      occurrence = await occurrenceFor(vocab.id, line.id, userId);
    } catch { checkFailedAt.set(vocab.id, Date.now()); /* an unchecked word is still shown; it is tried again later */ }
  }

  const lineAr = line ? (await get('SELECT text_ar FROM transcript_lines WHERE id=?', line.id))?.text_ar || null : null;
  if (!vocab) {
    return {
      found: false, word, tier, sentence, sentence_ar: lineAr,
      ai: aiAvailable(), ai_error: aiError || (aiConfigured() || tier === 'function' || tier === 'basic' ? null : OFFLINE_MESSAGE),
    };
  }
  const examples = await examplesOf(vocab.id, userId);
  const state = await userStateFor(userId, vocab.id);
  return {
    found: true,
    ...vocabularyPublic(vocab),
    tier: vocab.band || tier,
    arabic: state.user_arabic || occurrence?.contextual_meaning || vocab.arabic,
    contextual: !!occurrence?.contextual_meaning,
    context_note: occurrence?.context_note || null,
    can_explain: !!line && aiConfigured() && !occurrence?.contextual_meaning,
    ai_error: aiError,
    occurrence_id: occurrence?.id || null,
    context_sentence: occurrence?.sentence || sentence || null,
    context_arabic: occurrence?.sentence_ar || lineAr,
    timestamp_seconds: occurrence?.timestamp_seconds ?? (line?.start_seconds != null ? Math.floor(line.start_seconds) : null),
    examples,
    ...state,
  };
}
