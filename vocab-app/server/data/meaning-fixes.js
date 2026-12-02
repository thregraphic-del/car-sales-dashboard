// Applies lib/meaning-fixes.js to the shared vocabulary once per deploy: a word whose stored meaning differs gets the exact one,
// and its shared AI examples lose their Arabic (it was written with the wrong meaning; it is filled again when the word is next met).
// A learner's OWN meaning (user_arabic) is never touched.
import { all, run } from '../db/index.js';
import { MEANING_FIXES } from '../lib/meaning-fixes.js';
import { matchKey } from '../../public/js/shared/text.js';

export async function applyMeaningFixes() {
  const keys = MEANING_FIXES.map(([w]) => matchKey(w));
  const rows = await all(`SELECT id, match_key, arabic FROM vocabulary WHERE match_key IN (${keys.map(() => '?').join(',')})`, ...keys);
  const want = new Map(MEANING_FIXES.map(([w, ar]) => [matchKey(w), ar]));
  let fixed = 0;
  for (const r of rows) {
    const ar = want.get(r.match_key);
    if (!ar || r.arabic === ar) continue;
    await run('UPDATE vocabulary SET arabic = ? WHERE id = ?', ar, r.id);
    await run(`UPDATE examples SET arabic = NULL WHERE vocabulary_id = ? AND user_id IS NULL`, r.id);
    fixed += 1;
  }
  return fixed;
}
