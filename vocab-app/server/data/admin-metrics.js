// The control panel's NUMBERS — every figure is computed from the real tables (nothing is made up; an empty site shows zeros).
// overview() = the home screen; metric(name) = the page behind each button; userDetail(id) = one customer.
// Shape of a page (one renderer draws them all): { title, summary:[{label,value,note?}], charts:[{kind,title,...}], tables:[{title,columns,rows}] }.
import { all, get } from '../db/index.js';
import { httpError } from '../lib/errors.js';
import { listPayouts } from './team.js';
import { ledgerSummary, listSales } from './finance.js';
import { emailMap, emailFor } from './admin-tools.js';

/** How a customer is shown in the panel's lists: the email first (it is the sign-in name), else the name, else the username. */
const who = (emails, u) => emailFor(emails, u) || u.name || u.username || `#${u.id}`;
async function labelMap(sql) {
  const emails = await emailMap();
  return new Map((await all(sql)).map((u) => [u.id, who(emails, u)]));
}

const toInt = (v) => Number(v) || 0;
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const dayStr = (d) => d.toISOString().slice(0, 10);
const daysBack = (n) => dayStr(new Date(Date.now() - n * 86400000));
const lastDays = (n) => Array.from({ length: n }, (_, i) => daysBack(n - 1 - i));
const shortDay = (d) => d.slice(5);
const WD = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** Every (user, day) the learner did something real: practised, went through a word, or added a clip. */
async function activityRows(fromDay, userId = null) {
  const u = userId ? ' AND user_id = ?' : '';
  const p = userId ? [userId] : [];
  return all(
    `SELECT user_id, d FROM (
       SELECT user_id, substr(created_at, 1, 10) AS d FROM review_logs WHERE substr(created_at, 1, 10) >= ?${u}
       UNION SELECT user_id, day AS d FROM word_views WHERE day >= ?${u}
       UNION SELECT user_id, substr(created_at, 1, 10) AS d FROM sources WHERE substr(created_at, 1, 10) >= ?${u}
     ) AS a`, fromDay, ...p, fromDay, ...p, fromDay, ...p,
  );
}
const countBy = (rows, key) => { const m = new Map(); for (const r of rows) m.set(r[key], (m.get(r[key]) || 0) + 1); return m; };
function activeDaysByUser(rows) { const m = new Map(); for (const r of rows) { if (!m.has(r.user_id)) m.set(r.user_id, new Set()); m.get(r.user_id).add(r.d); } return m; }
function streakOf(days) { // consecutive days ending today or yesterday
  let n = 0; let d = daysBack(0);
  if (!days.has(d)) d = daysBack(1);
  while (days.has(d)) { n += 1; d = dayStr(new Date(new Date(`${d}T00:00:00Z`).getTime() - 86400000)); }
  return n;
}

async function watchRows(fromDay) {
  const rows = await all("SELECT key, value FROM app_settings WHERE key LIKE 'watch:%'");
  const out = [];
  for (const r of rows) {
    const [, uid, day] = r.key.split(':');
    if (day >= fromDay) { try { out.push({ user_id: Number(uid), day, min: (Number(JSON.parse(r.value).sec) || 0) / 60 }); } catch { /* skip */ } }
  }
  return out;
}
async function subscriptions() {
  const rows = await all("SELECT key, value FROM app_settings WHERE key LIKE 'sub:%'");
  const now = Date.now();
  const out = [];
  for (const r of rows) {
    try {
      const s = JSON.parse(r.value);
      if (!s?.until && !s?.cancelled_at) continue;
      out.push({ user_id: Number(r.key.slice(4)), until: s.until || null, trial: !!s.trial, active: !!s.until && new Date(s.until).getTime() > now, cancelled: !!s.cancelled_at });
    } catch { /* skip */ }
  }
  return out;
}

async function goalDays(fromDay) {
  const rows = await all('SELECT w.user_id, w.day, COUNT(*) AS n, u.daily_goal AS goal FROM word_views w JOIN users u ON u.id = w.user_id WHERE w.day >= ? GROUP BY w.user_id, w.day, u.daily_goal', fromDay);
  return rows.map((r) => ({ user_id: r.user_id, day: r.day, n: toInt(r.n), hit: toInt(r.n) >= (toInt(r.goal) || 10) }));
}

async function completion() {
  const rows = await all("SELECT id, user_id, title, youtube_id, duration_seconds AS dur, progress_seconds AS prog FROM sources WHERE kind = 'youtube' AND duration_seconds > 0 AND progress_seconds > 0");
  const done = rows.filter((r) => Number(r.prog) >= Number(r.dur) * 0.9);
  return { started: rows.length, finished: done.length, rows };
}

/** The money, from what is really recorded: the ledger of sales, the payouts to the team, the AI cost. */
export async function finance() {
  const led = await ledgerSummary();
  const payouts = (await listPayouts()).filter((p) => p.status === 'paid').reduce((n, p) => n + p.amount_cents, 0) / 100;
  const ai = await get('SELECT COALESCE(SUM(cost), 0) AS c FROM ai_cost_items');
  const aiMonth = await get('SELECT COALESCE(SUM(cost), 0) AS c FROM ai_cost_items WHERE day >= ?', `${daysBack(0).slice(0, 7)}-01`);
  const rate = led.rate;
  const aiSar = Number(ai.c) * rate;
  return { sales: led.total, sales_month: led.month, count: led.count, payouts, ai_usd: Number(ai.c), ai_usd_month: Number(aiMonth.c), ai_sar: aiSar, rate, net: led.total - payouts - aiSar };
}

/** The money page for a period: today / the last 7 days / the last 30 days / this month / everything. All from real records. */
const RANGE_LIST = [['today', 'اليوم'], ['7', 'آخر ٧ أيام'], ['30', 'آخر ٣٠ يوم'], ['month', 'هذا الشهر'], ['all', 'الكل']]; // an array on purpose: a JS object would put «7» and «30» first
export const RANGES = Object.fromEntries(RANGE_LIST);
export async function financeRange(range = 'month') {
  const r = Object.hasOwn(RANGES, range) ? range : 'month';
  const from = r === 'today' ? daysBack(0) : r === '7' ? daysBack(6) : r === '30' ? daysBack(29) : r === 'month' ? `${daysBack(0).slice(0, 7)}-01` : '';
  const inRange = (d) => !from || String(d || '').slice(0, 10) >= from;
  const sales = await listSales();
  const mine = sales.filter((s) => inRange(s.date));
  const revenue = mine.reduce((n, s) => n + s.amount, 0);
  const who = (s) => (s.uid ? `u${s.uid}` : `w${s.who}`);
  const firstDay = new Map(); // the day each payer first paid, ever
  for (const s of sales) { const k = who(s); if (!firstDay.has(k) || s.date < firstDay.get(k)) firstDay.set(k, s.date); }
  const payers = new Set(mine.map(who));
  const newPayers = [...payers].filter((k) => inRange(firstDay.get(k)));
  const byPlan = {};
  for (const s of mine) { const p = s.plan || '—'; byPlan[p] = byPlan[p] || { n: 0, sum: 0 }; byPlan[p].n += 1; byPlan[p].sum += s.amount; }
  let commission = 0;
  for (const row of await all("SELECT value FROM app_settings WHERE key LIKE 'ref:pay:%'")) { try { const v = JSON.parse(row.value); if (inRange(v.at)) commission += v.cents / 100; } catch { /* skip */ } }
  const paidOut = (await listPayouts()).filter((p) => p.status === 'paid' && inRange(p.decided_at)).reduce((n, p) => n + p.amount_cents, 0) / 100;
  const ai = Number((await get(`SELECT COALESCE(SUM(cost), 0) AS c FROM ai_cost_items ${from ? 'WHERE day >= ?' : ''}`, ...(from ? [from] : []))).c);
  const rate = (await ledgerSummary()).rate;
  const subs = (await subscriptions()).filter((s) => s.active);
  const regs = toInt((await get(`SELECT COUNT(*) AS c FROM users WHERE role <> 'guest' ${from ? 'AND substr(created_at, 1, 10) >= ?' : ''}`, ...(from ? [from] : []))).c);
  return {
    range: r, from, ranges: RANGE_LIST,
    revenue, payments: mine.length, payers: payers.size, new_payers: newPayers.length,
    new_accounts: regs, subscribers_now: subs.length, trials_now: subs.filter((s) => s.trial).length,
    by_plan: byPlan, commission, paid_out: paidOut, ai_usd: ai, ai_sar: ai * rate, rate,
    net: revenue - commission - ai * rate,
  };
}

/* ------------------------------------------------------------------ the home screen */
export async function overview() {
  const from30 = daysBack(29);
  const [{ c: usersTotal }, { c: new30 }, { c: newPrev }] = await Promise.all([
    get("SELECT COUNT(*) AS c FROM users WHERE role <> 'guest'"),
    get("SELECT COUNT(*) AS c FROM users WHERE role <> 'guest' AND substr(created_at, 1, 10) >= ?", from30),
    get("SELECT COUNT(*) AS c FROM users WHERE role <> 'guest' AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) < ?", daysBack(59), from30),
  ]);
  const act = await activityRows(from30);
  const byDay = countBy([...new Map(act.map((r) => [`${r.user_id}|${r.d}`, r])).values()], 'd');
  const byUser = activeDaysByUser(act);
  const wauDay = daysBack(6);
  const wau = new Set(act.filter((r) => r.d >= wauDay).map((r) => r.user_id)).size;
  const mau = byUser.size;
  const goals = await goalDays(from30);
  const comp = await completion();
  const logs = await get('SELECT COUNT(*) AS n, COALESCE(SUM(correct), 0) AS ok FROM review_logs WHERE substr(created_at, 1, 10) >= ?', from30);
  const saved = toInt((await get("SELECT COUNT(*) AS c FROM user_vocabulary WHERE state = 'saved'")).c);
  const watch = await watchRows(from30);
  const watchMin = watch.reduce((n, r) => n + r.min, 0);
  const subs = (await subscriptions()).filter((s) => s.active);
  const fin = await finance();
  const names = await labelMap("SELECT id, name, username FROM users WHERE role <> 'guest'");
  const stats = await all("SELECT user_id, COUNT(*) AS words FROM user_vocabulary WHERE state = 'saved' GROUP BY user_id");
  const wordsOf = new Map(stats.map((r) => [r.user_id, toInt(r.words)]));
  const accRows = await all('SELECT user_id, COUNT(*) AS n, SUM(correct) AS ok FROM review_logs WHERE substr(created_at, 1, 10) >= ? GROUP BY user_id', from30);
  const accOf = new Map(accRows.map((r) => [r.user_id, pct(toInt(r.ok), toInt(r.n))]));
  const top = [...byUser.entries()].filter(([id]) => names.has(id)).map(([id, days]) => ({ id, name: names.get(id), active_days: days.size, streak: streakOf(days), words: wordsOf.get(id) || 0, accuracy: accOf.get(id) ?? null }))
    .sort((a, b) => b.active_days - a.active_days || b.streak - a.streak || b.words - a.words).slice(0, 10);
  const levels = await all("SELECT v.level AS level, COUNT(*) AS n FROM user_vocabulary uv JOIN vocabulary v ON v.id = uv.vocabulary_id WHERE uv.state = 'saved' GROUP BY v.level");
  const wd = Array(7).fill(0);
  for (const r of new Map(act.map((x) => [`${x.user_id}|${x.d}`, x])).values()) wd[new Date(`${r.d}T00:00:00Z`).getUTCDay()] += 1;
  const newByDay = countBy(await all("SELECT substr(created_at, 1, 10) AS d FROM users WHERE role <> 'guest' AND substr(created_at, 1, 10) >= ?", from30), 'd');
  const watchByDay = new Map(); for (const r of watch) watchByDay.set(r.day, (watchByDay.get(r.day) || 0) + r.min);
  const days = lastDays(30);
  return {
    kpis: [
      { id: 'completion', label: 'معدل إنهاء المقاطع', value: `${pct(comp.finished, comp.started)}٪`, note: `${comp.finished} من ${comp.started} مقطع بدأوه` },
      { id: 'goal', label: 'معدل تحقيق الهدف اليومي', value: `${pct(goals.filter((g) => g.hit).length, goals.length)}٪`, note: `${goals.filter((g) => g.hit).length} من ${goals.length} يوم نشاط` },
      { id: 'accuracy', label: 'دقة الإجابات في التدريب', value: `${pct(toInt(logs.ok), toInt(logs.n))}٪`, note: `${toInt(logs.n)} إجابة آخر ٣٠ يوم` },
      { id: 'active', label: 'نشِطون هذا الأسبوع', value: String(wau), note: `من ${usersTotal} مسجّل · ${mau} هذا الشهر` },
      { id: 'words', label: 'متوسط الكلمات المحفوظة', value: String(usersTotal ? (saved / toInt(usersTotal)).toFixed(1) : 0), note: `${saved} كلمة عند ${usersTotal} عميل` },
      { id: 'watch', label: 'متوسط دقائق المشاهدة اليومية', value: String(mau ? (watchMin / 30 / mau).toFixed(1) : 0), note: `${Math.round(watchMin)} دقيقة آخر ٣٠ يوم` },
    ],
    headline: [
      { id: 'new_users', label: 'جدد آخر شهر', value: String(toInt(new30)), note: `الشهر اللي قبله: ${toInt(newPrev)}` },
      { id: 'subscribers', label: 'المشتركون الآن', value: String(subs.length), note: `${subs.filter((s) => s.trial).length} تجريبي` },
      { id: 'revenue', label: 'إجمالي المبيعات المسجّلة', value: `${fin.sales.toFixed(0)} ريال`, note: `الصافي التقريبي ${fin.net.toFixed(0)} ريال` },
      { id: 'users', label: 'العملاء المسجّلون', value: String(toInt(usersTotal)), note: 'اضغطي لعرضهم' },
    ],
    charts: [
      { kind: 'line', title: 'النشِطون يوميًا (٣٠ يوم)', series: [{ name: 'نشِطون', points: days.map((d) => ({ x: shortDay(d), y: byDay.get(d) || 0 })) }, { name: 'جدد', points: days.map((d) => ({ x: shortDay(d), y: newByDay.get(d) || 0 })) }] },
      { kind: 'bars', title: 'دقائق المشاهدة يوميًا', points: days.map((d) => ({ x: shortDay(d), y: Math.round(watchByDay.get(d) || 0) })) },
      { kind: 'donut', title: 'كلمات المستخدمين حسب المستوى', slices: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => ({ label: l, value: toInt(levels.find((x) => x.level === l)?.n) })) },
      { kind: 'bars', title: 'النشاط حسب اليوم من الأسبوع', points: WD.map((l, i) => ({ x: l, y: wd[i] })) },
    ],
    top10: top,
  };
}

/* ------------------------------------------------------------------ the page behind a button */
export async function metric(name) {
  const from30 = daysBack(29);
  const days = lastDays(30);
  if (name === 'completion') {
    const c = await completion();
    const byClip = new Map();
    for (const r of c.rows) { const k = r.youtube_id || r.title; const e = byClip.get(k) || { title: r.title, users: 0, done: 0 }; e.users += 1; if (Number(r.prog) >= Number(r.dur) * 0.9) e.done += 1; byClip.set(k, e); }
    const buckets = [0, 0, 0, 0, 0];
    for (const r of c.rows) buckets[Math.min(4, Math.floor((Number(r.prog) / Number(r.dur)) * 5))] += 1;
    return {
      title: 'معدل إنهاء المقاطع',
      summary: [{ label: 'بدأوا مقطعًا', value: c.started }, { label: 'أنهوه (٩٠٪ فأكثر)', value: c.finished }, { label: 'المعدل', value: `${pct(c.finished, c.started)}٪` }],
      charts: [{ kind: 'bars', title: 'كم وصل المشاهد من المقطع', points: ['١–٢٠٪', '٢١–٤٠٪', '٤١–٦٠٪', '٦١–٨٠٪', '٨١–١٠٠٪'].map((x, i) => ({ x, y: buckets[i] })) }],
      tables: [{ title: 'المقاطع: كم بدأها وكم أنهاها', columns: ['المقطع', 'بدأوا', 'أنهوا', 'المعدل'], rows: [...byClip.values()].sort((a, b) => b.users - a.users).slice(0, 25).map((e) => [e.title, e.users, e.done, `${pct(e.done, e.users)}٪`]) }],
    };
  }
  if (name === 'goal') {
    const g = await goalDays(from30);
    const byDay = new Map();
    for (const r of g) { const e = byDay.get(r.day) || { n: 0, hit: 0 }; e.n += 1; if (r.hit) e.hit += 1; byDay.set(r.day, e); }
    const per = new Map();
    for (const r of g) { const e = per.get(r.user_id) || { n: 0, hit: 0 }; e.n += 1; if (r.hit) e.hit += 1; per.set(r.user_id, e); }
    const names = await labelMap('SELECT id, name, username FROM users');
    return {
      title: 'تحقيق الهدف اليومي',
      summary: [{ label: 'أيام نشاط', value: g.length }, { label: 'حققوا الهدف', value: g.filter((x) => x.hit).length }, { label: 'المعدل', value: `${pct(g.filter((x) => x.hit).length, g.length)}٪` }],
      charts: [{ kind: 'line', title: 'نسبة تحقيق الهدف يوميًا ٪', series: [{ name: 'النسبة', points: days.map((d) => ({ x: shortDay(d), y: pct(byDay.get(d)?.hit || 0, byDay.get(d)?.n || 0) })) }] }],
      tables: [{ title: 'العملاء (الأعلى تحقيقًا أولًا)', columns: ['العميل', 'أيام النشاط', 'حقق الهدف', 'النسبة'], rows: [...per.entries()].sort((a, b) => pct(b[1].hit, b[1].n) - pct(a[1].hit, a[1].n) || b[1].n - a[1].n).slice(0, 30).map(([id, e]) => [names.get(id) || `#${id}`, e.n, e.hit, `${pct(e.hit, e.n)}٪`]) }],
    };
  }
  if (name === 'accuracy') {
    const bySource = await all('SELECT source, COUNT(*) AS n, SUM(correct) AS ok FROM review_logs WHERE substr(created_at, 1, 10) >= ? GROUP BY source', from30);
    const byDay = await all('SELECT substr(created_at, 1, 10) AS d, COUNT(*) AS n, SUM(correct) AS ok FROM review_logs WHERE substr(created_at, 1, 10) >= ? GROUP BY substr(created_at, 1, 10)', from30);
    const dm = new Map(byDay.map((r) => [r.d, pct(toInt(r.ok), toInt(r.n))]));
    const total = bySource.reduce((n, r) => n + toInt(r.n), 0); const ok = bySource.reduce((n, r) => n + toInt(r.ok), 0);
    return {
      title: 'دقة الإجابات',
      summary: [{ label: 'إجابات آخر ٣٠ يوم', value: total }, { label: 'الصحيحة', value: ok }, { label: 'الدقة', value: `${pct(ok, total)}٪` }],
      charts: [{ kind: 'line', title: 'الدقة يوميًا ٪', series: [{ name: 'الدقة', points: days.map((d) => ({ x: shortDay(d), y: dm.get(d) || 0 })) }] }],
      tables: [{ title: 'حسب نوع التدريب', columns: ['النوع', 'إجابات', 'الدقة'], rows: bySource.sort((a, b) => toInt(b.n) - toInt(a.n)).map((r) => [r.source, toInt(r.n), `${pct(toInt(r.ok), toInt(r.n))}٪`]) }],
    };
  }
  if (name === 'active' || name === 'users') {
    const act = await activityRows(from30);
    const names = new Map((await all("SELECT id, name, username, created_at FROM users WHERE role <> 'guest'")).map((u) => [u.id, u]));
    const emails = await emailMap();
    const per = activeDaysByUser(act);
    const dayCount = countBy([...new Map(act.map((r) => [`${r.user_id}|${r.d}`, r])).values()], 'd');
    const rows = [...names.values()].map((u) => ({ u, d: per.get(u.id)?.size || 0, streak: streakOf(per.get(u.id) || new Set()) })).sort((a, b) => b.d - a.d);
    return {
      title: name === 'users' ? 'العملاء المسجّلون' : 'النشِطون',
      summary: [{ label: 'مسجّلون', value: names.size }, { label: 'نشِطون آخر ٧ أيام', value: new Set(act.filter((r) => r.d >= daysBack(6)).map((r) => r.user_id)).size }, { label: 'نشِطون آخر ٣٠ يوم', value: per.size }],
      charts: [{ kind: 'bars', title: 'نشِطون كل يوم', points: days.map((d) => ({ x: shortDay(d), y: dayCount.get(d) || 0 })) }],
      tables: [{ title: 'كل العملاء (الأنشط أولًا) — اضغطي الاسم للتفاصيل', columns: ['العميل', 'الإيميل', 'أيام النشاط (٣٠)', 'أيام متتالية', 'انضم'], rows: rows.slice(0, 200).map((r) => [{ text: r.u.name || r.u.username || `#${r.u.id}`, user: r.u.id }, emailFor(emails, r.u) || '—', r.d, r.streak, String(r.u.created_at).slice(0, 10)]) }],
    };
  }
  if (name === 'new_users') {
    const list = await all("SELECT id, name, username, created_at FROM users WHERE role <> 'guest' AND substr(created_at, 1, 10) >= ? ORDER BY id DESC", from30);
    const emails = await emailMap();
    const by = countBy(list.map((u) => ({ d: String(u.created_at).slice(0, 10) })), 'd');
    return {
      title: 'العملاء الجدد آخر شهر',
      summary: [{ label: 'جدد آخر ٣٠ يوم', value: list.length }, { label: 'آخر ٧ أيام', value: list.filter((u) => String(u.created_at).slice(0, 10) >= daysBack(6)).length }],
      charts: [{ kind: 'bars', title: 'تسجيلات يوميًا', points: days.map((d) => ({ x: shortDay(d), y: by.get(d) || 0 })) }],
      tables: [{ title: 'الجدد', columns: ['العميل', 'الإيميل', 'التاريخ'], rows: list.map((u) => [{ text: u.name || '—', user: u.id }, emailFor(emails, u) || u.username || '—', String(u.created_at).slice(0, 10)]) }],
    };
  }
  if (name === 'words') {
    const lv = await all("SELECT v.level AS level, COUNT(*) AS n FROM user_vocabulary uv JOIN vocabulary v ON v.id = uv.vocabulary_id WHERE uv.state = 'saved' GROUP BY v.level");
    const emails = await emailMap();
    const per = await all("SELECT u.id, u.name, u.username, COUNT(*) AS n FROM user_vocabulary uv JOIN users u ON u.id = uv.user_id WHERE uv.state = 'saved' AND u.role <> 'guest' GROUP BY u.id, u.name, u.username ORDER BY n DESC LIMIT 30");
    const byDay = countBy(await all("SELECT substr(saved_at, 1, 10) AS d FROM user_vocabulary WHERE state = 'saved' AND substr(saved_at, 1, 10) >= ?", from30), 'd');
    const total = lv.reduce((n, r) => n + toInt(r.n), 0);
    return {
      title: 'الكلمات المحفوظة',
      summary: [{ label: 'إجمالي المحفوظ', value: total }, { label: 'كلمات فريدة متابَعة', value: toInt((await get("SELECT COUNT(DISTINCT vocabulary_id) AS c FROM user_vocabulary WHERE state = 'saved'")).c) }],
      charts: [{ kind: 'bars', title: 'كلمات محفوظة يوميًا', points: days.map((d) => ({ x: shortDay(d), y: byDay.get(d) || 0 })) }, { kind: 'donut', title: 'حسب المستوى', slices: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => ({ label: l, value: toInt(lv.find((x) => x.level === l)?.n) })) }],
      tables: [{ title: 'الأكثر حفظًا', columns: ['العميل', 'الكلمات'], rows: per.map((r) => [{ text: who(emails, r), user: r.id }, toInt(r.n)]) }],
    };
  }
  if (name === 'watch') {
    const w = await watchRows(from30);
    const by = new Map(); for (const r of w) by.set(r.day, (by.get(r.day) || 0) + r.min);
    const per = new Map(); for (const r of w) per.set(r.user_id, (per.get(r.user_id) || 0) + r.min);
    const names = await labelMap('SELECT id, name, username FROM users');
    return {
      title: 'دقائق المشاهدة',
      summary: [{ label: 'إجمالي آخر ٣٠ يوم (دقيقة)', value: Math.round(w.reduce((n, r) => n + r.min, 0)) }, { label: 'مشاهدون', value: per.size }],
      charts: [{ kind: 'bars', title: 'دقائق المشاهدة يوميًا', points: days.map((d) => ({ x: shortDay(d), y: Math.round(by.get(d) || 0) })) }],
      tables: [{ title: 'الأكثر مشاهدة', columns: ['العميل', 'دقائق'], rows: [...per.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([id, m]) => [{ text: names.get(id) || `#${id}`, user: id }, Math.round(m)]) }],
    };
  }
  if (name === 'subscribers') {
    const subs = await subscriptions();
    const names = await labelMap('SELECT id, name, username FROM users');
    return {
      title: 'المشتركون',
      summary: [{ label: 'مشتركون الآن', value: subs.filter((s) => s.active).length }, { label: 'تجريبي', value: subs.filter((s) => s.active && s.trial).length }, { label: 'منتهٍ أو ملغى', value: subs.filter((s) => !s.active).length }],
      charts: [],
      tables: [{ title: 'كل الاشتراكات', columns: ['العميل', 'الحالة', 'ينتهي'], rows: subs.sort((a, b) => Number(b.active) - Number(a.active)).map((s) => [{ text: names.get(s.user_id) || `#${s.user_id}`, user: s.user_id }, s.active ? (s.trial ? 'تجريبي' : 'مشترك') : s.cancelled ? 'ملغى' : 'منتهٍ', s.until ? s.until.slice(0, 10) : '—']) }],
    };
  }
  if (name === 'clips') {
    const rows = await all("SELECT title, youtube_id, COUNT(*) AS n, MAX(duration_seconds) AS dur FROM sources WHERE kind = 'youtube' GROUP BY title, youtube_id ORDER BY n DESC LIMIT 30");
    return { title: 'أكثر المقاطع إضافة', summary: [{ label: 'مقاطع مختلفة', value: toInt((await get("SELECT COUNT(DISTINCT youtube_id) AS c FROM sources WHERE kind = 'youtube'")).c) }], charts: [], tables: [{ title: 'الأكثر', columns: ['المقطع', 'مرات الإضافة', 'المدة (د)'], rows: rows.map((r) => [r.title, toInt(r.n), Math.round(toInt(r.dur) / 60)]) }] };
  }
  throw httpError(404, 'صفحة غير معروفة.');
}

/* ------------------------------------------------------------------ one customer */
export async function userDetail(id) {
  const u = await get('SELECT id, name, username, role, created_at, daily_goal FROM users WHERE id = ?', id);
  if (!u) throw httpError(404, 'ما لقينا هذا العميل.');
  const from30 = daysBack(29);
  const savedN = toInt((await get("SELECT COUNT(*) AS c FROM user_vocabulary WHERE user_id = ? AND state = 'saved'", id)).c);
  const lv = await all("SELECT v.level AS level, COUNT(*) AS n FROM user_vocabulary uv JOIN vocabulary v ON v.id = uv.vocabulary_id WHERE uv.user_id = ? AND uv.state = 'saved' GROUP BY v.level", id);
  const logs = await get('SELECT COUNT(*) AS n, COALESCE(SUM(correct), 0) AS ok FROM review_logs WHERE user_id = ?', id);
  const logs30 = await get('SELECT COUNT(*) AS n, COALESCE(SUM(correct), 0) AS ok FROM review_logs WHERE user_id = ? AND substr(created_at, 1, 10) >= ?', id, from30);
  const mastered = toInt((await get("SELECT COUNT(*) AS c FROM user_vocabulary WHERE user_id = ? AND state = 'saved' AND mastery >= 0.8", id)).c);
  const clips = await all("SELECT title, duration_seconds AS dur, progress_seconds AS prog, created_at FROM sources WHERE user_id = ? AND kind = 'youtube' ORDER BY id DESC LIMIT 15", id);
  const act = await activityRows(from30, id);
  const mine = new Set(act.map((r) => r.d));
  const g = (await goalDays(from30)).filter((x) => x.user_id === id);
  const w = (await watchRows(from30)).filter((r) => r.user_id === id);
  const sub = (await subscriptions()).find((s) => s.user_id === id);
  const ai = await get('SELECT COALESCE(SUM(cost), 0) AS c FROM ai_cost_items WHERE user_id = ? AND day >= ?', id, `${daysBack(0).slice(0, 7)}-01`);
  const days = lastDays(30);
  const wMin = new Map(w.map((r) => [r.day, r.min]));
  const finished = clips.filter((c) => Number(c.dur) > 0 && Number(c.prog) >= Number(c.dur) * 0.9).length;
  return {
    title: u.name || u.username || `#${u.id}`,
    user: { id: u.id, role: u.role, joined: String(u.created_at).slice(0, 10), email: emailFor(await emailMap(), u) },
    summary: [
      { label: 'الإيميل (اسم الدخول)', value: emailFor(await emailMap(), u) || u.username || '—' },
      { label: 'كلمات محفوظة', value: savedN }, { label: 'كلمات متقنة', value: mastered },
      { label: 'دقة الإجابات (كل الوقت)', value: `${pct(toInt(logs.ok), toInt(logs.n))}٪`, note: `${toInt(logs.n)} إجابة` },
      { label: 'دقة آخر ٣٠ يوم', value: `${pct(toInt(logs30.ok), toInt(logs30.n))}٪` },
      { label: 'أيام نشاط (٣٠)', value: mine.size }, { label: 'أيام متتالية', value: streakOf(mine) },
      { label: 'تحقيق الهدف', value: `${pct(g.filter((x) => x.hit).length, g.length)}٪`, note: `الهدف ${toInt(u.daily_goal) || 10} كلمة/يوم` },
      { label: 'مقاطع أنهاها', value: `${finished} من ${clips.length}` },
      { label: 'مشاهدة (٣٠ يوم)', value: `${Math.round(w.reduce((n, r) => n + r.min, 0))} د` },
      { label: 'الاشتراك', value: sub?.active ? (sub.trial ? 'تجريبي' : 'مشترك') : 'بدون', note: sub?.until ? `حتى ${sub.until.slice(0, 10)}` : '' },
      { label: 'تكلفة الذكاء (الشهر)', value: `$${Number(ai.c).toFixed(2)}` },
    ],
    charts: [
      { kind: 'bars', title: 'نشاطه يوميًا (١ = نشط)', points: days.map((d) => ({ x: shortDay(d), y: mine.has(d) ? 1 : 0 })) },
      { kind: 'bars', title: 'دقائق مشاهدته', points: days.map((d) => ({ x: shortDay(d), y: Math.round(wMin.get(d) || 0) })) },
      { kind: 'donut', title: 'كلماته حسب المستوى', slices: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => ({ label: l, value: toInt(lv.find((x) => x.level === l)?.n) })) },
    ],
    tables: [{ title: 'آخر مقاطعه', columns: ['المقطع', 'التقدم', 'أُضيف'], rows: clips.map((c) => [c.title, Number(c.dur) > 0 ? `${pct(Number(c.prog) || 0, Number(c.dur))}٪` : '—', String(c.created_at).slice(0, 10)]) }],
  };
}
