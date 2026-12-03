// The control panel's numbers come from the real tables: known rows in → known numbers out. (And an empty site shows zeros, not invented data.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase } from './helpers.js';

const db = freshDatabase('lexitube-metrics-');
let dbi; let M;
before(async () => { dbi = await import('../server/db/index.js'); await dbi.driver(); M = await import('../server/data/admin-metrics.js'); });
after(async () => { await dbi.close(); db.cleanup(); });
const today = new Date().toISOString().slice(0, 10);
const iso = (d) => `${d}T10:00:00.000Z`;

test('an empty site shows zeros', async () => {
  const o = await M.overview();
  assert.equal(o.kpis.find((k) => k.id === 'completion').value, '0٪');
  assert.equal(o.headline.find((k) => k.id === 'subscribers').value, '0');
  assert.equal(o.top10.length, 0);
});

test('known rows give the known numbers', async () => {
  const mk = async (name) => dbi.insert("INSERT INTO users (username, name, role, created_at, daily_goal) VALUES (?, ?, 'user', ?, 2)", name, name, iso(today));
  const a = await mk('ali'); const b = await mk('badr'); const c = await mk('cara');
  // words
  await dbi.run("INSERT INTO vocabulary (term, match_key, item_type, level, arabic, similar_json, origin) VALUES ('alpha','alpha','word','A2','أ','[]','ai')");
  await dbi.run("INSERT INTO vocabulary (term, match_key, item_type, level, arabic, similar_json, origin) VALUES ('beta','beta','word','B1','ب','[]','ai')");
  const va = (await dbi.get("SELECT id FROM vocabulary WHERE term='alpha'")).id; const vb = (await dbi.get("SELECT id FROM vocabulary WHERE term='beta'")).id;
  const uv = (u, v) => dbi.insert("INSERT INTO user_vocabulary (user_id, vocabulary_id, state, saved_at) VALUES (?, ?, 'saved', ?)", u, v, iso(today));
  const uva = await uv(a, va); await uv(a, vb); await uv(b, va);
  // answers: ali 3 right + 1 wrong, badr 1 wrong → 3 of 5 = 60 %
  for (const ok of [1, 1, 1, 0]) await dbi.run("INSERT INTO review_logs (user_id, user_vocabulary_id, source, grade, correct, created_at) VALUES (?, ?, 'flashcard', 'good', ?, ?)", a, uva, ok, iso(today));
  await dbi.run("INSERT INTO review_logs (user_id, user_vocabulary_id, source, grade, correct, created_at) VALUES (?, ?, 'quiz', 'again', 0, ?)", b, (await dbi.get('SELECT id FROM user_vocabulary WHERE user_id = ?', b)).id, iso(today));
  // goal (2 words/day): ali reached it (2 views), badr did not (1 view)
  await dbi.run('INSERT INTO word_views (user_id, day, vocabulary_id) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)', a, today, va, a, today, vb, b, today, va);
  // clips: ali finished one (95 %), badr started one (30 %)
  await dbi.run("INSERT INTO sources (user_id, kind, youtube_id, title, duration_seconds, progress_seconds, created_at, analyzed_at) VALUES (?, 'youtube', 'AAAAAAAAAAA', 'one', 100, 95, ?, ?)", a, iso(today), iso(today));
  await dbi.run("INSERT INTO sources (user_id, kind, youtube_id, title, duration_seconds, progress_seconds, created_at, analyzed_at) VALUES (?, 'youtube', 'BBBBBBBBBBB', 'two', 100, 30, ?, ?)", b, iso(today), iso(today));
  // a subscriber
  await dbi.run("INSERT INTO app_settings (key, value) VALUES (?, ?)", `sub:${a}`, JSON.stringify({ until: new Date(Date.now() + 86400000 * 5).toISOString(), trial: false }));
  // a recorded sale
  const { addSale } = await import('../server/data/finance.js');
  await addSale({ amount: 99, plan: 'شهري', who: 'ali' });

  const o = await M.overview();
  const k = Object.fromEntries(o.kpis.map((x) => [x.id, x.value]));
  assert.equal(k.completion, '50٪', 'one of two started clips was finished');
  assert.equal(k.goal, '50٪', 'one of two active days reached the goal');
  assert.equal(k.accuracy, '60٪', '3 of 5 answers');
  assert.equal(k.active, '2', 'ali and badr did something this week');
  assert.equal(k.words, '1.0', '3 saved words / 3 customers');
  const h = Object.fromEntries(o.headline.map((x) => [x.id, x.value]));
  assert.equal(h.new_users, '3');
  assert.equal(h.subscribers, '1');
  assert.equal(h.revenue, '99 ريال');
  assert.equal(o.top10[0].name, 'ali', 'the most committed first');
  assert.equal(o.top10.length, 2, 'cara did nothing: not in the list');
  assert.equal(o.charts.find((c) => c.kind === 'donut').slices.find((s) => s.label === 'A2').value, 2);

  const d = await M.userDetail(a);
  assert.equal(d.summary.find((s) => s.label === 'كلمات محفوظة').value, 2);
  assert.equal(d.summary.find((s) => s.label.startsWith('دقة الإجابات (كل')).value, '75٪');
  const comp = await M.metric('completion');
  assert.equal(comp.summary.find((s) => s.label === 'المعدل').value, '50٪');
  for (const m of ['goal', 'accuracy', 'active', 'users', 'new_users', 'words', 'watch', 'subscribers', 'clips']) assert.ok((await M.metric(m)).title, m);
  await assert.rejects(() => M.metric('nope'));
  const fin = await M.finance();
  assert.equal(fin.sales, 99);
  assert.equal(fin.net, 99, 'no payouts and no AI cost yet');
});
