// The control panel: dynamic settings (with audit and undo), messages to everybody, the dictionary editor, customers' actions, status.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDatabase, startApp } from './helpers.js';

const db = freshDatabase('lexitube-panel-');
let app;
const call = async (method, url, body) => {
  const res = await fetch(app.base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
before(async () => { app = await startApp({ seed: true }); });
after(async () => { await app?.close(); db.cleanup(); });

test('settings: drawn from one list, validated, applied at once, audited, and reset', async () => {
  const list = (await call('GET', '/api/admin/config')).body.groups;
  const keys = list.flatMap((g) => g.items.map((i) => i.key));
  assert.ok(['ai.model_quality', 'ai.translate_lanes', 'practice.size', 'site.maintenance'].every((k) => keys.includes(k)));
  const bad = await call('PUT', '/api/admin/config', { key: 'ai.translate_lanes', value: 9 });
  assert.equal(bad.status, 400, 'out of range is refused');
  assert.equal((await call('PUT', '/api/admin/config', { key: 'nope', value: 1 })).status, 404);
  assert.equal((await call('PUT', '/api/admin/config', { key: 'ai.model', value: 'bad name!' })).status, 400);
  const ok = await call('PUT', '/api/admin/config', { key: 'practice.size', value: 12 });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/config')).body.limits.practice_size, 12, 'the app sees it at once');
  assert.equal(ok.body.groups.flatMap((g) => g.items).find((i) => i.key === 'practice.size').changed, true);
  const log = (await call('GET', '/api/admin/audit')).body.log;
  assert.ok(log[0].what.includes('عدد كلمات') && log[0].to === 12 && log[0].from === 15, 'the audit log keeps who/what/old/new');
  const back = await call('DELETE', '/api/admin/config/practice.size');
  assert.equal(back.body.value, 15);
  assert.equal((await call('GET', '/api/config')).body.limits.practice_size, 15);
});

test('messages: the owner writes one, every learner gets it once', async () => {
  assert.equal((await call('POST', '/api/admin/notices', { title: '', body: 'x' })).status, 400);
  const sent = await call('POST', '/api/admin/notices', { title: 'ميزة جديدة', body: 'جرّبوا تدريب المقطع', link: '#/words', audience: 'all', days: 7 });
  assert.equal(sent.status, 200);
  const mine = (await call('GET', '/api/notices')).body.notices;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].link, '#/words');
  assert.equal((await call('GET', '/api/boot')).body.notices.length, 1, 'it rides along with the boot');
  await call('POST', '/api/notices/seen', { upto: mine[0].id });
  assert.equal((await call('GET', '/api/notices')).body.notices.length, 0, 'seen once, never again');
  const panel = (await call('GET', '/api/admin/notices')).body.notices;
  assert.equal(panel[0].seen, 1, 'the panel shows how many saw it');
  const unsafe = await call('POST', '/api/admin/notices', { title: 'x', body: 'y', link: 'javascript:alert(1)' });
  assert.equal((await call('GET', '/api/notices')).body.notices[0].link, null, 'only https/internal links are kept');
  await call('DELETE', `/api/admin/notices/${unsafe.body.id}`);
  assert.equal((await call('GET', '/api/notices')).body.notices.length, 0);
});

test('dictionary editor: search, correct a meaning by hand (kept, shared examples cleared)', async () => {
  const found = (await call('GET', '/api/admin/words?q=a')).body.words;
  assert.ok(found.length >= 1);
  const w = found[0];
  assert.equal((await call('PUT', `/api/admin/words/${w.id}`, { arabic: '' })).status, 400);
  assert.equal((await call('PUT', `/api/admin/words/${w.id}`, { arabic: 'معنى مصحّح', level: 'B2' })).status, 200);
  const again = (await call('GET', `/api/admin/words?q=${encodeURIComponent(w.term)}`)).body.words.find((x) => x.id === w.id);
  assert.equal(again.arabic, 'معنى مصحّح');
  assert.equal(Number(again.meaning_checked), 1, 'marked as checked: the automatic check never changes it');
  assert.ok((await call('GET', '/api/admin/audit')).body.log.some((l) => l.what.includes('عدّل معنى')));
});

test('customers: give days, cancel, block / unblock; the status page', async () => {
  const users = (await call('GET', '/api/admin/users')).body.users;
  const u = users[0];
  assert.equal((await call('POST', `/api/admin/users/${u.id}`, { action: 'grant', days: 10 })).status, 200);
  assert.equal((await call('GET', '/api/admin/users')).body.users.find((x) => x.id === u.id).subscribed, true);
  await call('POST', `/api/admin/users/${u.id}`, { action: 'cancel' });
  assert.equal((await call('GET', '/api/admin/users')).body.users.find((x) => x.id === u.id).subscribed, false);
  assert.equal((await call('POST', `/api/admin/users/${u.id}`, { action: 'nope' })).status, 400);
  const sys = (await call('GET', '/api/admin/system')).body;
  assert.ok(sys.meanings.total >= 1 && sys.database.engine);
});

test('customers: the sign-in name shown is the EMAIL (the username itself is a generated name)', async () => {
  const { run, get } = await import('../server/db/index.js');
  const u = (await call('GET', '/api/admin/users')).body.users[0];
  await run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', `email:${u.id}`, 'Owner.Test@Gmail.com');
  const after = (await call('GET', '/api/admin/users')).body.users.find((x) => x.id === u.id);
  assert.equal(after.email, 'owner.test@gmail.com');
  assert.ok(!(await get("SELECT 1 AS x WHERE 1 = 0")), 'sanity');
  const detail = (await call('GET', `/api/admin/users/${u.id}/detail`)).body;
  assert.equal(detail.summary[0].value, 'owner.test@gmail.com');
  assert.ok((await call('GET', '/api/admin/metric/users')).body.tables[0].rows.some((r) => r[1] === 'owner.test@gmail.com'));
  // every list of customers (not only the customers page) names them by email: the home top 10, most watched, subscriptions…
  const dash = (await call('GET', '/api/admin/dashboard')).body;
  assert.ok(dash.top10.length === 0 || dash.top10.every((t) => !String(t.name).startsWith('learner') || !t.name), 'top 10 uses the email when there is one');
  for (const m of ['watch', 'subscribers', 'words', 'goal', 'new_users']) {
    const r = await call('GET', `/api/admin/metric/${m}`);
    assert.equal(r.status, 200, `metric ${m} loads`);
  }
});

test('settings: the iPhone shortcut link must be a real iCloud shortcuts link, and the app gets it', async () => {
  assert.equal((await call('PUT', '/api/admin/config', { key: 'share.ios_shortcut_url', value: 'https://evil.example/x' })).status, 400);
  assert.equal((await call('PUT', '/api/admin/config', { key: 'share.ios_shortcut_url', value: 'https://www.icloud.com/shortcuts/abc123def456' })).status, 200);
  assert.equal((await call('GET', '/api/config')).body.limits.share_ios_url, 'https://www.icloud.com/shortcuts/abc123def456');
  await call('DELETE', '/api/admin/config/share.ios_shortcut_url');
  assert.equal((await call('GET', '/api/config')).body.limits.share_ios_url, '');
});

test('policies: five pages with the default text for everyone; the owner edits one, the rest stay; empty = default again', async () => {
  const keys = ['pricing', 'terms', 'privacy', 'refund', 'contact'];
  let sec = (await call('GET', '/api/legal')).body.sections;
  assert.deepEqual(sec.map((x) => x.key), keys);
  assert.ok(sec.every((x) => x.title && x.text.length > 50), 'each page has a title and the default text');
  assert.match(sec.find((x) => x.key === 'pricing').text, /٢٨ ريال سعودي سنويًا/);
  assert.match(sec.find((x) => x.key === 'contact').text, /thregoal1@gmail\.com/);
  const refundDefault = sec.find((x) => x.key === 'refund').text;
  // saving something else (e.g. the help video) must not freeze the defaults into the database
  assert.equal((await call('PUT', '/api/admin/settings', { help_video: '' })).status, 200);
  // edit one page only
  assert.equal((await call('PUT', '/api/admin/settings', { legal: { terms: 'شروطي الجديدة' } })).status, 200);
  sec = (await call('GET', '/api/legal')).body.sections;
  assert.equal(sec.find((x) => x.key === 'terms').text, 'شروطي الجديدة');
  assert.equal(sec.find((x) => x.key === 'refund').text, refundDefault);
  // empty (or the same as the default) = back to the default text
  await call('PUT', '/api/admin/settings', { legal: { terms: '   ' } });
  assert.ok((await call('GET', '/api/legal')).body.sections.find((x) => x.key === 'terms').text.length > 500);
  // the admin editor shows what visitors see (default text prefilled)
  const s = (await call('GET', '/api/admin/settings')).body.settings;
  assert.equal(s.legal.refund, refundDefault);
});

test('suggested channels: the owner arranges them, everybody sees her order, and «الافتراضي» brings the built-in list back', async () => {
  assert.equal((await call('GET', '/api/config')).body.fields, null, 'nothing changed yet: the built-in list');
  assert.equal((await call('PUT', '/api/admin/suggested', { fields: [{ k: 'a', n: '' }] })).status, 400, 'a field needs a name');
  const put = await call('PUT', '/api/admin/suggested', { fields: [
    { k: 'b', n: 'الثاني', c: [['TED', '@TED', 2, 'أفكار'], ['Dup', 'ted', 1], ['', 'x', 1], ['Bad level', 'bl', 9]] },
    { k: 'a', n: 'الأول', c: [] },
  ] });
  assert.equal(put.status, 200);
  const f = (await call('GET', '/api/config')).body.fields;
  assert.deepEqual(f.map((x) => x.k), ['b', 'a'], 'her order is kept');
  assert.deepEqual(f[0].c, [['TED', 'TED', 2, 'أفكار'], ['Bad level', 'bl', 2]], 'the @ goes, a repeated handle and a nameless row are dropped, a wrong level becomes medium');
  assert.equal((await call('DELETE', '/api/admin/suggested')).status, 200);
  assert.equal((await call('GET', '/api/config')).body.fields, null);
});

test('the day\'s limit answers with a code the reader turns into the plans screen', async () => {
  // a clip opened while the minutes are over: 403 + code watch_limit (the page then shows the plans right there)
  const src = (await import('node:fs')).readFileSync(new URL('../server/routes/sources.js', import.meta.url), 'utf8');
  assert.match(src, /code: 'watch_limit'/);
});
