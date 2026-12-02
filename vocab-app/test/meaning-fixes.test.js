// Small words get their exact Arabic meaning (along = «على طول / بمحاذاة», never «معاً»).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase } from './helpers.js';

const db = freshDatabase('lexitube-fixes-');
let dbi;
before(async () => {
  dbi = await import('../server/db/index.js');
  await dbi.driver(); // creates the schema
});
after(async () => { await dbi.close(); db.cleanup(); });

test('an AI meaning that was wrong is replaced once, and its example loses the wrong Arabic', async () => {
  const { upsertVocabulary, addExample } = await import('../server/data/vocabulary.js');
  // the row as the AI once made it
  await dbi.run(`INSERT INTO vocabulary (term, match_key, item_type, level, arabic, similar_json, origin) VALUES ('along', 'along', 'word', 'A2', 'معاً', '[]', 'ai')`);
  const { id } = await dbi.get(`SELECT id FROM vocabulary WHERE match_key = 'along'`);
  await addExample(id, 'We walked along the beach.', 'مشينا معاً على الشاطئ.', 'example');
  const { applyMeaningFixes } = await import('../server/data/meaning-fixes.js');
  assert.equal(await applyMeaningFixes(), 1);
  assert.equal((await dbi.get('SELECT arabic FROM vocabulary WHERE id = ?', id)).arabic, 'على طول / بمحاذاة');
  assert.equal((await dbi.get('SELECT arabic FROM examples WHERE vocabulary_id = ?', id)).arabic, null);
  assert.equal(await applyMeaningFixes(), 0, 'nothing to do the second time');
  // a new word from the AI with a loose meaning gets the exact one
  const across = await upsertVocabulary({ term: 'across', arabic: 'في كل مكان', level: 'A2' });
  assert.equal((await dbi.get('SELECT arabic FROM vocabulary WHERE id = ?', across.id)).arabic, 'عبر / على الجانب الآخر من');
});
