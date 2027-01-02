// The owner's panel (/admin.html): numbers, customers, the team and payouts, prices and contact details.
// It talks to /api/admin/* which only the administrator account can use. Nothing here runs in the background.
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const riyal = (c) => `${(Number(c || 0) / 100).toLocaleString('en', { maximumFractionDigits: 2 })} ريال`;
const usd = (v) => `$${Number(v || 0).toFixed(2)}`;
const date = (iso) => String(iso || '').slice(0, 10);
const LEGAL_PAGES = [['pricing', 'الباقات والأسعار'], ['terms', 'الشروط والأحكام'], ['privacy', 'سياسة الخصوصية'], ['refund', 'سياسة الاسترجاع والإلغاء'], ['contact', 'التواصل معنا']];

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'صار خطأ.'), { status: res.status });
  return data;
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

// Seven sections; a section may have several pages (tabs). Every page is one function below.
const SECTIONS = [
  ['home', '🏠 الرئيسية', [['overview', 'لوحة القياس']]],
  ['people', '👥 العملاء', [['users', 'العملاء']]],
  ['money', '💰 المال', [['finance', '💵 المبيعات والأرباح'], ['promos', '🎟️ الأكواد'], ['team', 'الفريق'], ['payouts', 'طلبات التحويل'], ['settings', 'الأسعار والتواصل']]],
  ['content', '📚 المحتوى', [['curated', '🎬 المقاطع'], ['suggested', '📺 قنوات أضف'], ['words', '📖 القاموس والمعاني']]],
  ['messages', '📣 الرسائل', [['notices', 'رسالة للكل'], ['feedback', '💬 الآراء']]],
  ['control', '⚙️ التحكم', [['config', 'الذكاء والموقع']]],
  ['system', '🖥️ النظام', [['system', 'الحالة'], ['audit', 'سجل التعديلات']]],
];
const TABS = SECTIONS.flatMap(([, , tabs]) => tabs);
const sectionOf = (t) => SECTIONS.find(([, , tabs]) => tabs.some(([k]) => k === t)) || SECTIONS[0];
const TASK_AR = { translate: 'ترجمة', summary: 'ملخص', recap: 'سوالف', words: 'كلمات', explain: 'شرح', forms: 'تصريف', synonyms: 'مرادفات', suggest: 'اقتراح', ar2en: 'عربي→إنجليزي' };
// the hash: «#users» a page, «#m/goal» the page behind a number, «#u/12» one customer
const fromHash = () => (location.hash || '').replace('#', '') || 'overview';
let tab = fromHash();
if (!/^(m|u)\//.test(tab) && !TABS.some(([k]) => k === tab)) tab = 'overview';
let pendingCount = 0;

function shell(inner) {
  const [secId, , tabs] = sectionOf(tab);
  app.innerHTML = `<header class="ad-top"><div class="ad-top-in">
    <div class="ad-brand">3Goal <small>لوحة التحكم</small></div>
    <a class="ad-back" href="/">← الموقع</a>
    <nav class="ad-tabs" role="tablist" aria-label="الأقسام">${SECTIONS.map(([id, l, t]) => `<button class="ad-tab" role="tab" data-sec="${id}" aria-selected="${id === secId}">${l}${id === 'money' && pendingCount ? `<span class="n">${pendingCount}</span>` : ''}</button>`).join('')}</nav>
    ${tabs.length > 1 ? `<nav class="ad-tabs ad-sub" role="tablist" aria-label="صفحات القسم">${tabs.map(([k, l]) => `<button class="ad-tab" role="tab" data-tab="${k}" aria-selected="${k === tab}">${l}${k === 'payouts' && pendingCount ? `<span class="n">${pendingCount}</span>` : ''}</button>`).join('')}</nav>` : ''}
    </div></header><main>${inner}</main>`;
  app.querySelectorAll('[data-sec]').forEach((b) => b.addEventListener('click', () => { tab = SECTIONS.find(([id]) => id === b.dataset.sec)[2][0][0]; location.hash = tab; load(); }));
  app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; location.hash = tab; load(); }));
}

/* ------------------------------------------------------------------ charts (plain SVG, no library) */
const PAL = ['#0B7F7B', '#F29F1D', '#8b5cf6', '#ec4899', '#3b82f6', '#22a35a'];
const nfmt = (n) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n * 10) / 10));
function lineChart({ title, series }) {
  const W = 600; const H = 190; const P = { l: 34, r: 10, t: 12, b: 26 };
  const pts = series[0]?.points || [];
  const max = Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.y)));
  const x = (i) => P.l + (i * (W - P.l - P.r)) / Math.max(1, pts.length - 1);
  const y = (v) => P.t + (H - P.t - P.b) * (1 - v / max);
  const lines = series.map((s, k) => {
    const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
    const area = k === 0 ? `<path d="${d} L${x(s.points.length - 1).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z" fill="${PAL[0]}" opacity=".12"/>` : '';
    return `${area}<path d="${d}" fill="none" stroke="${PAL[k]}" stroke-width="2.2" stroke-linejoin="round"/>`;
  }).join('');
  const ticks = [0, 0.5, 1].map((t) => `<g><line x1="${P.l}" x2="${W - P.r}" y1="${y(max * t)}" y2="${y(max * t)}" stroke="currentColor" opacity=".12"/><text x="${P.l - 6}" y="${y(max * t) + 4}" text-anchor="end" font-size="10" fill="currentColor" opacity=".6">${nfmt(max * t)}</text></g>`).join('');
  const xl = pts.map((p, i) => (i % Math.ceil(pts.length / 6) === 0 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="currentColor" opacity=".6">${esc(p.x)}</text>` : '')).join('');
  const legend = series.length > 1 ? `<div class="lg">${series.map((s, k) => `<span><i style="background:${PAL[k]}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return `<section class="card chart"><h2>${esc(title)}</h2>${legend}<div class="svgw" dir="ltr"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${ticks}${lines}${xl}</svg></div></section>`;
}
function barChart({ title, points }) {
  const W = 600; const H = 190; const P = { l: 34, r: 10, t: 12, b: 26 };
  const max = Math.max(1, ...points.map((p) => p.y));
  const bw = (W - P.l - P.r) / points.length;
  const bars = points.map((p, i) => { const h = ((H - P.t - P.b) * p.y) / max; return `<rect x="${P.l + i * bw + bw * 0.15}" y="${H - P.b - h}" width="${bw * 0.7}" height="${Math.max(h, p.y ? 2 : 0)}" rx="3" fill="${PAL[0]}"><title>${esc(p.x)}: ${p.y}</title></rect>`; }).join('');
  const ticks = [0, 0.5, 1].map((t) => `<g><line x1="${P.l}" x2="${W - P.r}" y1="${H - P.b - (H - P.t - P.b) * t}" y2="${H - P.b - (H - P.t - P.b) * t}" stroke="currentColor" opacity=".12"/><text x="${P.l - 6}" y="${H - P.b - (H - P.t - P.b) * t + 4}" text-anchor="end" font-size="10" fill="currentColor" opacity=".6">${nfmt(max * t)}</text></g>`).join('');
  const step = Math.ceil(points.length / 7);
  const xl = points.map((p, i) => (i % step === 0 ? `<text x="${P.l + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="currentColor" opacity=".6">${esc(p.x)}</text>` : '')).join('');
  return `<section class="card chart"><h2>${esc(title)}</h2><div class="svgw" dir="ltr"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${ticks}${bars}${xl}</svg></div></section>`;
}
function donutChart({ title, slices }) {
  const total = slices.reduce((n, s) => n + s.value, 0);
  const R = 62; const C = 2 * Math.PI * R; let off = 0;
  const arcs = total ? slices.map((s, i) => { const len = (s.value / total) * C; const el = `<circle r="${R}" cx="80" cy="80" fill="none" stroke="${PAL[i % PAL.length]}" stroke-width="26" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 80 80)"><title>${esc(s.label)}: ${s.value}</title></circle>`; off += len; return el; }).join('') : `<circle r="${R}" cx="80" cy="80" fill="none" stroke="currentColor" opacity=".12" stroke-width="26"/>`;
  return `<section class="card chart"><h2>${esc(title)}</h2><div class="donut"><svg viewBox="0 0 160 160" role="img" aria-label="${esc(title)}">${arcs}<text x="80" y="86" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor">${total}</text></svg>
    <ul class="lg col">${slices.map((s, i) => `<li><i style="background:${PAL[i % PAL.length]}"></i>${esc(s.label)} <b class="num">${s.value}</b> <span class="muted tiny">${pct(s.value, total)}٪</span></li>`).join('')}</ul></div></section>`;
}
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
const chartHtml = (c) => (c.kind === 'line' ? lineChart(c) : c.kind === 'donut' ? donutChart(c) : barChart(c));
const cell = (v) => (v && typeof v === 'object' ? (v.user ? `<a class="lnk" href="#u/${v.user}">${esc(v.text)}</a>` : esc(v.text)) : esc(v ?? ''));
/** A generic page: summary numbers, charts, tables (one renderer draws every drill-down). */
function pageBody(d) {
  return `${d.summary?.length ? `<div class="kpis">${d.summary.map((s) => `<div class="kpi"><b class="${/[\u0600-\u06FF]/.test(String(s.value)) ? '' : 'num'}">${esc(s.value)}</b><span>${esc(s.label)}${s.note ? `<small>${esc(s.note)}</small>` : ''}</span></div>`).join('')}</div>` : ''}
    ${d.charts?.length ? `<div class="cols">${d.charts.map(chartHtml).join('')}</div>` : ''}
    ${(d.tables || []).map((t) => `<section class="card scroll"><h2>${esc(t.title)}</h2>${t.rows.length ? `<table><tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>${t.rows.map((r) => `<tr>${r.map((v) => `<td>${cell(v)}</td>`).join('')}</tr>`).join('')}</table>` : '<p class="muted">لا توجد بيانات بعد.</p>'}</section>`).join('')}`;
}
async function metricPage(name) {
  const d = await api('GET', `/api/admin/metric/${encodeURIComponent(name)}`);
  tab = 'overview';
  shell(`<div class="row" style="gap:10px;align-items:center"><a class="btn sm" href="#overview">← الرئيسية</a><h1 style="margin:0">${esc(d.title)}</h1></div>${pageBody(d)}`);
}
async function userPage(id) {
  const d = await api('GET', `/api/admin/users/${encodeURIComponent(id)}/detail`);
  tab = 'users';
  shell(`<div class="row" style="gap:10px;align-items:center"><a class="btn sm" href="#users">← العملاء</a><h1 style="margin:0">${esc(d.title)} <span class="muted tiny">منذ ${esc(d.user.joined)}</span></h1></div>${pageBody(d)}`);
}

const kpi = (n, label, cls = '') => `<div class="kpi ${cls}"><b class="${/[\u0600-\u06FF]/.test(String(n)) ? '' : 'num'}">${n}</b><span>${label}</span></div>`;

/* ------------------------------------------------------------------ views */
async function overview() {
  const [d, o] = await Promise.all([api('GET', '/api/admin/dashboard'), api('GET', '/api/admin/overview').catch(() => null)]);
  if (o) pendingCount = o.team.pending_requests;
  const card = (k, big = false) => `<a class="kpi lk${big ? ' big' : ''}" href="#m/${k.id}"><b class="${/[\u0600-\u06FF]/.test(String(k.value)) ? '' : 'num'}">${esc(k.value)}</b><span>${esc(k.label)}<small>${esc(k.note || '')}</small></span><i aria-hidden="true">‹</i></a>`;
  const f = d.finance;
  const max = o ? Math.max(0.0001, ...o.ai.daily.map((x) => x.cost)) : 1;
  shell(`<h1>لوحة القياس <span class="muted tiny">أرقام حقيقية من الموقع · اضغطي أي رقم لتفاصيله</span></h1>
    <div class="kpis">${d.headline.map((k) => card(k, true)).join('')}</div>
    <h2 class="sec">المؤشرات (آخر ٣٠ يوم)</h2>
    <div class="kpis">${d.kpis.map((k) => card(k)).join('')}</div>
    <a class="card fin lk" href="#finance"><div><h2 style="margin:0 0 6px">💵 المال</h2><span class="muted tiny">المبيعات المسجّلة − عمولات الفريق − تكلفة الذكاء الاصطناعي (× ${f.rate})</span></div>
      <div class="fin-n"><span><b class="num">${f.sales.toFixed(0)}</b>مبيعات</span><span><b class="num">${f.payouts.toFixed(0)}</b>عمولات محوّلة</span><span><b class="num">${f.ai_sar.toFixed(0)}</b>ذكاء اصطناعي</span><span class="net"><b class="num">${f.net.toFixed(0)}</b>الصافي (ريال)</span></div></a>
    <div class="cols">${d.charts.map(chartHtml).join('')}</div>
    <section class="card scroll"><h2>🏆 أعلى ١٠ ملتزمين <span class="muted tiny">أكثر أيام نشاط في آخر ٣٠ يوم</span></h2>${d.top10.length ? `<table><tr><th>#</th><th>العميل</th><th>أيام النشاط</th><th>أيام متتالية</th><th>كلمات</th><th>الدقة</th></tr>
      ${d.top10.map((u, i) => `<tr><td class="num">${i + 1}</td><td><a class="lnk" href="#u/${u.id}">${esc(u.name)}</a></td><td class="num">${u.active_days}</td><td class="num">${u.streak}</td><td class="num">${u.words}</td><td class="num">${u.accuracy === null ? '—' : `${u.accuracy}٪`}</td></tr>`).join('')}</table>` : '<p class="muted">ما فيه نشاط بعد.</p>'}</section>
    ${o ? `<section class="card"><h2>تكلفة الذكاء الاصطناعي آخر ١٤ يوم <span class="muted tiny">${usd(o.ai.month)} هذا الشهر</span></h2>${o.ai.daily.length ? `<div class="bars">${o.ai.daily.map((x) => `<div class="bar"><span class="num">${x.day.slice(5)}</span><i style="width:${Math.max(2, (x.cost / max) * 100)}%"></i><span class="num">${usd(x.cost)}</span></div>`).join('')}</div>` : '<p class="muted">ما فيه استهلاك.</p>'}</section>` : ''}`);
}

async function users(showGuests = false) {
  const { users: list, guest_count: guestCount = 0 } = await api('GET', `/api/admin/users${showGuests ? '?guests=1' : ''}`);
  const ROLE = { admin: 'مسؤول', guest: 'زائر', user: 'عميل' };
  shell(`<h1>العملاء <span class="muted tiny">(${list.length})</span></h1>
    <div class="row wrap" style="gap:8px;align-items:center"><input class="input" id="uq" type="search" placeholder="ابحث بالاسم أو الإيميل…" aria-label="بحث" style="flex:1;min-width:180px"><button class="btn sm" id="ug" type="button">${showGuests ? '← الحسابات المسجّلة' : `👤 الزوار (${guestCount})`}</button></div>
    <section class="card scroll"><table><tr><th>الاسم</th><th>الإيميل (اسم الدخول)</th><th>النوع</th><th>الاشتراك</th><th>انضم</th><th>كلمات</th><th>مقاطع</th><th>ذكاء (الشهر)</th><th>إجراءات</th></tr>
    ${list.map((u) => `<tr data-u="${u.id}" data-q="${esc(`${u.name} ${u.username} ${u.email}`.toLowerCase())}"><td><a class="lnk" href="#u/${u.id}">${esc(u.name || u.username || '#' + u.id)}</a>${u.blocked ? ' <span class="chip bad">موقوف</span>' : ''}</td><td class="num">${esc(u.email || u.username || '—')}</td>
      <td><span class="chip ${u.role === 'admin' ? 'good' : ''}">${ROLE[u.role] || esc(u.role)}</span></td>
      <td>${u.subscribed ? `<span class="chip good">مشترك</span><div class="tiny muted num">${esc(date(u.until))}</div>` : '<span class="muted tiny">—</span>'}</td>
      <td class="num">${esc(date(u.created_at))}</td><td class="num">${u.words}</td><td class="num">${u.sources}</td><td class="num">${usd(u.ai_month)}</td>
      <td>${u.role === 'admin' ? '' : `<div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" data-ua="grant" data-days="30">+٣٠ يوم</button>${u.subscribed ? '<button class="btn sm" data-ua="cancel">إلغاء اشتراك</button>' : ''}<button class="btn sm bad" data-ua="${u.blocked ? 'unblock' : 'block'}">${u.blocked ? 'تفعيل' : 'إيقاف'}</button></div>`}</td></tr>`).join('')}
    </table></section>`);
  $('#ug').addEventListener('click', () => users(!showGuests));
  $('#uq').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); app.querySelectorAll('tr[data-u]').forEach((r) => { r.hidden = !!q && !r.dataset.q.includes(q); }); });
  app.querySelectorAll('[data-ua]').forEach((b) => {
    let armed = null;
    b.addEventListener('click', async () => {
      if (!armed) { const old = b.textContent; b.textContent = 'أكيد؟'; armed = setTimeout(() => { b.textContent = old; armed = null; }, 3500); return; } // two taps: the first asks «are you sure»
      clearTimeout(armed); b.disabled = true;
      try { await api('POST', `/api/admin/users/${b.closest('[data-u]').dataset.u}`, { action: b.dataset.ua, days: Number(b.dataset.days) || undefined }); toast('تم ✓'); users(); } catch (err) { toast(err.message); b.disabled = false; }
    });
  });
}

// 🤝 The team: one short row per marketer, closed; tap a row to open everything about them (who came, how, who paid, the commission, the wallet).
const SRC = { link: ['رابط', 'good'], code: ['كود', 'warn'] };
const srcChip = (x) => (SRC[x] ? `<span class="chip ${SRC[x][1]}">${SRC[x][0]}</span>` : '<span class="muted tiny">—</span>');
const planTxt = (p) => (p === 'yearly' ? 'سنوي' : p === 'monthly' ? 'شهري' : '—');
const rateTxt = (r) => (r ? (r.mode === 'percent' ? `${r.value}٪` : `${r.value} ريال`) : '—');
const copyBtn = (text, label) => `<button class="btn sm" type="button" data-copy="${esc(text)}">${label}</button>`;

async function team() {
  const [{ members }, { settings }] = await Promise.all([api('GET', '/api/admin/team'), api('GET', '/api/admin/settings')]);
  const rule = settings.commission.value ? (settings.commission.mode === 'percent' ? `${settings.commission.value}٪ من المبلغ المدفوع` : `${settings.commission.value} ريال عن كل اشتراك`) : 'لم تُحدَّد';
  const sum = (k) => members.reduce((n, m) => n + (m.stats?.[k] || 0), 0);
  const pending = members.reduce((n, m) => n + (m.pending ? 1 : 0), 0);
  let sort = 'earn'; let q = '';
  shell(`<h1>الفريق والمسوّقون <span class="muted tiny">(${members.length})</span></h1>
    <div class="tm-totals">
      <div><span class="tiny muted">إجمالي المبيعات</span><b class="num">${riyal(sum('revenue_cents'))}</b></div>
      <div><span class="tiny muted">عمولات الفريق</span><b class="num">${riyal(sum('commission_cents'))}</b></div>
      <div><span class="tiny muted">عدد المسوّقين</span><b class="num">${members.length}</b></div>
      <div><span class="tiny muted">طلبات السحب</span><b class="num">${pending}</b></div></div>
    <p class="muted tiny" style="margin:0">القاعدة الحالية: العمولة <b>${esc(rule)}</b>، وتنحسب تلقائيًا بعد تأكيد الدفع. اضغطي على أي مسوّق لتفاصيله. <a href="#payouts" data-go="payouts">طلبات التحويل ←</a></p>
    <div class="row" style="gap:8px;flex-wrap:wrap"><input class="input" id="tmQ" type="search" placeholder="ابحثي بالإيميل أو الاسم أو الكود…" style="flex:1;min-width:180px">
      <select class="input" id="tmSort" style="max-width:190px"><option value="earn">الأعلى ربحًا</option><option value="payers">الأكثر دافعين</option><option value="signups">الأكثر تسجيلًا</option><option value="new">الأحدث</option></select></div>
    <div id="tmList" class="tm-list2"></div>`);
  app.querySelector('[data-go]')?.addEventListener('click', (e) => { e.preventDefault(); location.hash = 'payouts'; });
  const key = { earn: (m) => m.earned || 0, payers: (m) => m.stats.payers, signups: (m) => m.stats.signups, new: (m) => m.id };
  const row = (m) => `<section class="tm-row" data-m="${m.id}">
      <button class="tm-head" type="button" aria-expanded="false">
        <span class="tm-who"><b>${esc(m.name)}</b><span class="tiny muted en-inline">${esc(m.email || '')}</span></span>
        <span class="chip num">${esc(m.code)}</span>
        <span class="tm-mini tiny muted">زيارات <b class="num">${m.stats.visits}</b> · سجّلوا <b class="num">${m.stats.signups}</b> · دفعوا <b class="num">${m.stats.payers}</b></span>
        <b class="tm-money num">${riyal(m.available)}</b><span class="tm-caret" aria-hidden="true">▾</span></button>
      <div class="tm-body hidden"></div></section>`;
  const draw = () => {
    const t = q.trim().toLowerCase();
    const list = members.filter((m) => !t || `${m.name} ${m.email} ${m.code}`.toLowerCase().includes(t)).sort((a, b) => key[sort](b) - key[sort](a));
    $('#tmList').innerHTML = list.length ? list.map(row).join('') : '<p class="muted">ما في نتائج.</p>';
  };
  draw();
  $('#tmQ').addEventListener('input', (e) => { q = e.target.value; draw(); });
  $('#tmSort').addEventListener('change', (e) => { sort = e.target.value; draw(); });
  $('#tmList').addEventListener('click', async (e) => {
    const head = e.target.closest('.tm-head');
    if (!head) return;
    const box = head.closest('.tm-row');
    const body = box.querySelector('.tm-body');
    const open = body.classList.toggle('hidden') === false;
    head.setAttribute('aria-expanded', String(open));
    box.classList.toggle('open', open);
    if (open && !body.dataset.loaded) {
      body.innerHTML = '<p class="muted" style="padding:10px">جاري التحميل…</p>';
      try { memberBody(body, await api('GET', `/api/admin/team/${box.dataset.m}/detail`), settings); body.dataset.loaded = '1'; } catch (err) { body.innerHTML = `<p class="bad" style="padding:10px">${esc(err.message)}</p>`; }
    }
  });
}

/** The inside of one opened member: sections you can open/close, so nothing is crowded. */
function memberBody(body, d, settings) {
  const { member: m, stats: st, wallet: w, rates } = d;
  const link = `${location.origin}/register?ref=${encodeURIComponent(m.code)}`;
  const box = (title, inner, open = false) => `<details class="tm-sec" ${open ? 'open' : ''}><summary>${title}</summary><div class="tm-sec-in">${inner}</div></details>`;
  const kv = (label, v) => `<div><span class="tiny muted">${label}</span><b class="num">${v}</b></div>`;
  const clients = d.clients.length ? `<div class="scroll"><table class="tm-tbl"><tr><th>الإيميل</th><th>الجوال</th><th>التسجيل</th><th>المصدر</th><th>الدفع</th><th>الاشتراك</th><th>المدفوع</th><th>عمولته</th></tr>
      ${d.clients.map((c) => `<tr><td class="en-inline">${esc(c.email || c.name || '—')}</td><td class="num">${esc(c.phone || '—')}</td><td class="num">${esc(date(c.at))}</td><td>${srcChip(c.source)}</td><td>${c.paid ? '<span class="chip good">دفع</span>' : '<span class="chip">لم يدفع</span>'}</td><td>${planTxt(c.plan)}</td><td class="num">${c.paid ? riyal(c.amount_cents) : '—'}</td><td class="num">${c.commission_cents ? riyal(c.commission_cents) : '—'}</td></tr>`).join('')}</table></div>` : '<p class="muted">ما سجّل أحد بعد.</p>';
  const pays = d.payments.length ? `<div class="scroll"><table class="tm-tbl"><tr><th>التاريخ</th><th>العميل</th><th>الاشتراك</th><th>قبل الخصم</th><th>الخصم</th><th>المدفوع</th><th>المصدر</th><th>النسبة</th><th>العمولة</th></tr>
      ${d.payments.map((p) => `<tr><td class="num">${esc(date(p.at))}</td><td class="en-inline">${esc(p.email || '—')}</td><td>${planTxt(p.plan)}</td><td class="num">${p.list_cents ? riyal(p.list_cents) : '—'}</td><td class="num">${p.discount_cents ? riyal(p.discount_cents) : '—'}</td><td class="num"><b>${riyal(p.amount_cents)}</b></td><td>${srcChip(p.source)}</td><td class="num">${rateTxt(p.rate)}</td><td class="num"><b>${riyal(p.commission_cents)}</b></td></tr>`).join('')}</table></div>` : '<p class="muted">ما في دفعات بعد.</p>';
  const ST = { pending: ['بانتظارك', 'warn'], paid: ['تم التحويل', 'good'], rejected: ['مرفوض', 'bad'] };
  const transfers = d.payouts.length ? `<ul class="tm-ul">${d.payouts.map((p) => `<li><b class="num">${riyal(p.amount_cents)}</b><span class="chip ${ST[p.status]?.[1] || ''}">${ST[p.status]?.[0] || esc(p.status)}</span><span class="tiny muted num">${esc(date(p.decided_at || p.created_at))}</span>${p.note ? `<span class="tiny muted">${esc(p.note)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted tiny">ما في تحويلات.</p>';
  body.innerHTML = `
    ${box('📇 معلومات المسوّق', `<div class="tm-info"><div><span class="tiny muted">الاسم</span><b>${esc(m.name)}</b></div><div><span class="tiny muted">الإيميل</span><b class="en-inline">${esc(m.email || '—')}</b></div><div><span class="tiny muted">الكود</span><b class="num">${esc(m.code)}</b></div></div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px"><input class="input en" readonly dir="ltr" value="${esc(link)}" style="flex:1;min-width:200px">${copyBtn(link, 'نسخ الرابط')}${copyBtn(m.code, 'نسخ الكود')}</div>`, true)}
    ${box('📊 إحصائيات التسويق', `<div class="tm-kv">${kv('زيارات الرابط', st.visits)}${kv('سجّلوا بالرابط', st.signups_link)}${kv('سجّلوا بالكود', st.signups_code)}${kv('دفعوا', st.payers)}${kv('اشتراكات شهرية', st.monthly)}${kv('اشتراكات سنوية', st.yearly)}${kv('المبيعات', riyal(st.revenue_cents))}${kv('نسبة العمولة', rateTxt(rates.commission))}${kv('إجمالي الأرباح', riyal(w.earned))}${kv('المتاح', riyal(w.available))}${kv('المحوّل', riyal(w.paid))}</div>`, true)}
    ${box(`👥 العملاء المسجّلون عن طريقه (${d.clients.length})`, clients)}
    ${box(`💳 الدفعات والعمولات (${d.payments.length})`, pays)}
    ${box('⚙️ إعدادات المسوّق', `<div class="row" style="gap:10px;flex-wrap:wrap;align-items:end">
        <label class="f tiny">خصم العميل ٪ ${rates.custom_discount ? '(خاص)' : '(الافتراضي)'}<input class="input num" style="max-width:90px" type="number" min="0" max="90" data-rdisc value="${rates.discount}"></label>
        <label class="f tiny">نوع العمولة<select class="input" data-rmode><option value="percent" ${rates.commission.mode === 'percent' ? 'selected' : ''}>٪ من الدفعة</option><option value="fixed" ${rates.commission.mode === 'fixed' ? 'selected' : ''}>مبلغ ثابت</option></select></label>
        <label class="f tiny">القيمة ${rates.custom_commission ? '(خاصة)' : '(الافتراضية)'}<input class="input num" style="max-width:90px" type="number" min="0" step="0.5" data-rval value="${rates.commission.value}"></label>
        <label class="tiny"><input type="checkbox" data-ractive ${rates.active ? 'checked' : ''}> الكود والرابط مفعّلان</label>
        <button class="btn sm good" type="button" data-rsave>حفظ</button></div>
      <p class="tiny muted" style="margin:6px 0 0">الافتراضي للجميع: خصم ${settings.ref_discount}٪ وعمولة ${rateTxt(settings.commission)} — تغيّرينه من «الإعدادات».</p>`)}
    ${box('👛 المحفظة', `<div class="tm-kv">${kv('إجمالي الأرباح', riyal(w.earned))}${kv('معلّق (قيد السحب)', riyal(w.pending))}${kv('متاح للسحب', riyal(w.available))}${kv('محوّل سابقًا', riyal(w.paid))}</div>
      <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap"><input class="input num" style="max-width:130px" type="number" step="0.01" placeholder="المبلغ بالريال" data-amt><input class="input" style="flex:1;min-width:160px" placeholder="ملاحظة / سبب الإضافة" data-note><button class="btn sm" type="button" data-credit>إضافة رصيد يدوي</button></div>
      <h4 style="margin:14px 0 4px">سجل التحويلات</h4>${transfers}`)}`;
  body.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast('نُسخ ✓'); } catch { toast('ما قدرنا ننسخ'); } }));
  body.querySelector('[data-rsave]').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await api('PUT', `/api/admin/team/${m.id}/rates`, { discount: $('[data-rdisc]', body).value, active: $('[data-ractive]', body).checked, commission: { mode: $('[data-rmode]', body).value, value: $('[data-rval]', body).value } }); memberBody(body, r.detail, settings); toast('تم حفظ إعدادات المسوّق ✓'); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
  });
  body.querySelector('[data-credit]').addEventListener('click', async (e) => {
    const amount = Number($('[data-amt]', body).value);
    if (!amount) return toast('اكتبي المبلغ');
    e.currentTarget.disabled = true;
    try { await api('POST', `/api/admin/team/${m.id}/credit`, { amount, note: $('[data-note]', body).value }); memberBody(body, await api('GET', `/api/admin/team/${m.id}/detail`), settings); toast('تمت الإضافة ✓'); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
  });
}

// 🏦 Transfer requests: one small card each, with the bank details; the owner sends the money from her bank, then taps «تم التحويل».
async function payouts() {
  const { payouts: list } = await api('GET', '/api/admin/payouts');
  pendingCount = list.filter((p) => p.status === 'pending').length;
  const ST = { pending: ['بانتظارك', 'warn'], paid: ['تم التحويل', 'good'], rejected: ['مرفوض', 'bad'] };
  const card = (p) => `<section class="card po-card" data-p="${p.id}">
      <div class="row" style="justify-content:space-between;gap:8px"><div><b>${esc(p.name)}</b> <span class="chip num">${esc(p.code)}</span><div class="tiny muted en-inline">${esc(p.email || '')}</div></div>
        <div style="text-align:left"><b class="num" style="font-size:20px">${riyal(p.amount_cents)}</b><div><span class="chip ${ST[p.status]?.[1] || ''}">${ST[p.status]?.[0] || esc(p.status)}</span></div></div></div>
      ${p.bank ? `<div class="po-bank"><div><span class="tiny muted">صاحب الحساب</span><b>${esc(p.bank.holder)}</b></div><div><span class="tiny muted">البنك</span><b>${esc(p.bank.bank)}</b></div>
        <div style="grid-column:1/-1"><span class="tiny muted">الآيبان</span><b class="num" dir="ltr" style="text-align:right;letter-spacing:.5px">${esc(p.bank.iban)}</b> <button class="btn sm" type="button" data-copy="${esc(p.bank.iban)}">نسخ</button></div></div>` : '<p class="tiny muted">طلب قديم بدون بيانات بنكية — تواصلي معه.</p>'}
      <div class="tiny muted num">الطلب: ${esc(date(p.created_at))}${p.decided_at ? ` · القرار: ${esc(date(p.decided_at))}` : ''}${p.note ? ` · ${esc(p.note)}` : ''}</div>
      ${p.status === 'pending' ? `<div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn good sm" data-act="paid" type="button">تم التحويل ✓</button>
        <input class="input" data-why placeholder="سبب الرفض (مطلوب عند الرفض)" style="flex:1;min-width:170px"><button class="btn bad sm" data-act="reject" type="button">رفض</button></div>` : ''}</section>`;
  shell(`<h1>طلبات التحويل <span class="muted tiny">(${pendingCount} بانتظارك)</span></h1>
    <p class="muted tiny" style="margin:0">حوّلي المبلغ من حسابك البنكي للآيبان الظاهر، ثم اضغطي «تم التحويل»: يُخصم من رصيده ويوصله إشعار. لو رفضتِ، يرجع المبلغ لرصيده المتاح ويوصله السبب.</p>
    ${list.length ? list.map(card).join('') : '<section class="card muted">ما في طلبات.</section>'}`);
  app.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast('نُسخ ✓'); } catch { toast('ما قدرنا ننسخ'); } }));
  app.querySelectorAll('[data-act]').forEach((b) => {
    let armed = null;
    b.addEventListener('click', async () => {
      const cardEl = b.closest('[data-p]');
      const why = $('[data-why]', cardEl)?.value.trim() || '';
      if (b.dataset.act === 'reject' && !why) { toast('اكتبي سبب الرفض'); $('[data-why]', cardEl)?.focus(); return; }
      // two taps: the first asks "are you sure"
      if (!armed) { const old = b.textContent; b.textContent = 'أكيد؟'; armed = setTimeout(() => { b.textContent = old; armed = null; }, 3500); return; }
      clearTimeout(armed);
      b.disabled = true;
      try { await api('POST', `/api/admin/payouts/${cardEl.dataset.p}`, { action: b.dataset.act, note: b.dataset.act === 'paid' ? 'حوّلنا لك المبلغ' : why }); toast(b.dataset.act === 'paid' ? 'تم تسجيل التحويل ✓' : 'تم الرفض والمبلغ رجع لرصيده'); payouts(); } catch (err) { toast(err.message); b.disabled = false; }
    });
  });
}

async function settings() {
  const { settings: s } = await api('GET', '/api/admin/settings');
  const rows = [...s.pricing, { name: '', price: '', period: '', note: '' }];
  shell(`<h1>الإعدادات والأسعار</h1>
    <div class="cols">
      <section class="card" style="display:grid;gap:12px"><h2>التسويق بالعمولة</h2>
        <label class="f">خصم الترحيب (٪) لكل من يدخل برابط أو كود مسوّق، على أول دفعة فقط<input class="input num" id="cDisc" type="number" min="0" max="90" step="1" value="${s.ref_discount}"></label>
        <label class="f">طريقة الحساب<select class="input" id="cMode"><option value="percent" ${s.commission.mode === 'percent' ? 'selected' : ''}>نسبة من كل دفعة (٪)</option><option value="fixed" ${s.commission.mode === 'fixed' ? 'selected' : ''}>مبلغ ثابت عن كل دفعة (ريال)</option></select></label>
        <label class="f">عمولة المسوّق (القيمة)<input class="input num" id="cVal" type="number" min="0" step="0.5" value="${s.commission.value}"></label>
        <label class="f">الحد الأدنى لطلب التحويل (ريال)<input class="input num" id="cMin" type="number" min="1" value="${s.min_payout}"></label></section>
      <section class="card" style="display:grid;gap:12px"><h2>بيانات التواصل (تظهر لكل المستخدمين)</h2>
        <label class="f">الإيميل<input class="input num" id="ctMail" type="email" value="${esc(s.contact.email)}" placeholder="name@example.com"></label>
        <label class="f">رقم الواتساب <small>بالصيغة الدولية بدون + (مثل 9665xxxxxxxx)</small><input class="input num" id="ctWa" inputmode="tel" value="${esc(s.contact.whatsapp)}" placeholder="9665xxxxxxxx"></label>
        <label class="f">رقم الاتصال<input class="input num" id="ctPh" inputmode="tel" value="${esc(s.contact.phone)}" placeholder="9665xxxxxxxx"></label>
        <label class="f">انستقرام <small>اسم الحساب أو الرابط</small><input class="input num" id="ctIg" value="${esc(s.contact.instagram)}" placeholder="username"></label>
        <label class="f">تيك توك <small>اسم الحساب أو الرابط</small><input class="input num" id="ctTk" value="${esc(s.contact.tiktok)}" placeholder="username"></label>
        <label class="f">يوتيوب <small>اسم القناة (بدون @) أو الرابط</small><input class="input num" id="ctYt" value="${esc(s.contact.youtube)}" placeholder="channel"></label>
        <label class="f">إكس (تويتر)<input class="input num" id="ctX" value="${esc(s.contact.x)}" placeholder="username"></label>
        <label class="f">سناب شات<input class="input num" id="ctSn" value="${esc(s.contact.snapchat)}" placeholder="username"></label>
        <label class="f">تيليجرام<input class="input num" id="ctTg" value="${esc(s.contact.telegram)}" placeholder="username"></label>
        <label class="f">فيسبوك<input class="input num" id="ctFb" value="${esc(s.contact.facebook)}" placeholder="page or username"></label></section>
    </div>
    <section class="card"><h2>الأسعار (خطط الاشتراك)</h2><p class="muted tiny" style="margin-top:0">للتوثيق والعرض الحين؛ تُستخدم لما يُربط الدفع. اترك الاسم فاضيًا لحذف الصف.</p>
      <div id="prices">${rows.map((p) => `<div class="pr-row"><input class="input" data-k="name" placeholder="اسم الخطة" value="${esc(p.name)}"><input class="input num" data-k="price" type="number" min="0" step="0.5" placeholder="السعر (ريال)" value="${p.price}"><input class="input" data-k="period" placeholder="مثل: شهري" value="${esc(p.period)}"><input class="input" data-k="note" placeholder="ملاحظة" value="${esc(p.note)}"></div>`).join('')}</div>
      <button class="btn sm" id="addRow" type="button">＋ صف</button></section>
    <section class="card"><h2>الأسعار والشروط والسياسات</h2><p class="muted tiny" style="margin-top:0">لتطابق الأسعار تلقائيًا مع السياسات اكتبي <b class="en-inline">{monthly_price}</b> مكان سعر الشهري و<b class="en-inline">{yearly_price}</b> مكان سعر السنوي، وتتحدث الأرقام لحالها كل ما غيّرتِ الأسعار. خمسة أقسام تظهر للناس في «الشروط والسياسات» (وفي الصفحة العامة <span class="en-inline">/legal.html</span> قبل تسجيل الدخول). عدّل أي قسم هنا واحفظ. اترك القسم فاضيًا لإرجاع النص الأصلي. فقرة جديدة = سطر فاضي، وسطر يبدأ بـ «-» يصير نقطة.</p>
      ${LEGAL_PAGES.map(([k, t]) => `<label class="f">${t}<textarea class="input" data-legal="${k}" rows="9">${esc((s.legal || {})[k] || '')}</textarea></label>`).join('')}</section>
    <section class="card"><h2>فيديو شرح الموقع</h2><p class="muted tiny" style="margin-top:0">رابط الفيديو من Google Drive (لازم يكون مشارك «أي شخص لديه الرابط»). يظهر زر الفيديو فوق في الموقع، وإذا فرغتيه يختفي الزر.</p>
      <label class="f">الرابط<input class="input en" id="hvUrl" dir="ltr" placeholder="https://drive.google.com/file/d/…" value="${esc(s.help_video || '')}"></label></section>
    <div><button class="btn primary" id="save">حفظ الإعدادات</button></div>`);
  $('#addRow').addEventListener('click', () => { $('#prices').insertAdjacentHTML('beforeend', '<div class="pr-row"><input class="input" data-k="name" placeholder="اسم الخطة"><input class="input num" data-k="price" type="number" min="0" step="0.5" placeholder="السعر (ريال)"><input class="input" data-k="period" placeholder="مثل: شهري"><input class="input" data-k="note" placeholder="ملاحظة"></div>'); });
  $('#save').addEventListener('click', async (e) => {
    const pricing = [...app.querySelectorAll('.pr-row')].map((r) => Object.fromEntries([...r.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value]))).filter((p) => p.name.trim());
    e.currentTarget.disabled = true;
    try {
      await api('PUT', '/api/admin/settings', { help_video: $('#hvUrl').value, legal: Object.fromEntries([...app.querySelectorAll('[data-legal]')].map((t) => [t.dataset.legal, t.value])), commission: { mode: $('#cMode').value, value: Number($('#cVal').value) }, ref_discount: Number($('#cDisc').value), min_payout: Number($('#cMin').value), contact: { email: $('#ctMail').value, whatsapp: $('#ctWa').value, phone: $('#ctPh').value, instagram: $('#ctIg').value, tiktok: $('#ctTk').value, youtube: $('#ctYt').value, x: $('#ctX').value, snapchat: $('#ctSn').value, telegram: $('#ctTg').value, facebook: $('#ctFb').value }, pricing });
      toast('تم الحفظ ✓');
    } catch (err) { toast(err.message); }
    e.currentTarget.disabled = false;
  });
}

// 🎬 EVERY clip: published, waiting, and every clip anybody added to the site. ＋ adds a clip straight to the published list.
async function curated() {
  const { clips, categories } = await api('GET', '/api/admin/curated/all');
  const opts = (sel) => categories.map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const ST = { published: ['منشور', 'good'], queued: ['ينتظر نشرك', 'warn'], loaded: ['مضاف من مستخدمين', ''] };
  const waiting = clips.filter((c) => c.status === 'queued').length;
  shell(`<div class="row" style="gap:10px;align-items:center;justify-content:space-between"><h1 style="margin:0">المقاطع <span class="muted tiny">(${clips.length}${waiting ? ` · ينتظر نشرك ${waiting}` : ''})</span></h1>
      <button class="fab" id="cvPlus" type="button" aria-label="إضافة مقطع" title="إضافة مقطع">＋</button></div>
    <section class="card hidden" id="cvForm" style="display:none;gap:10px"><h2 style="margin:0">إضافة مقطع للمقاطع المقترحة</h2><p class="muted tiny" style="margin:0">ينشر فورًا لكل المستخدمين بدون انتظار.</p>
      <div class="row" style="gap:8px;flex-wrap:wrap"><input class="input en" id="cvUrl" dir="ltr" style="flex:2;min-width:220px" placeholder="رابط يوتيوب https://youtu.be/…"><select class="input" id="cvCat" style="flex:1;min-width:130px">${opts('')}</select><button class="btn good" id="cvAdd" type="button">نشر ✓</button></div></section>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><input class="input" id="cvQ" type="search" placeholder="ابحثي في المقاطع…" style="flex:1;min-width:180px">
      ${[['all', 'الكل'], ['published', 'منشور'], ['queued', 'ينتظر'], ['loaded', 'مضاف من مستخدمين']].map(([k, l]) => `<button class="btn sm" data-f="${k}" type="button">${l}</button>`).join('')}</div>
    <section class="card" id="cvList"></section>`);
  let filter = 'all'; let q = '';
  const draw = () => {
    const list = clips.filter((c) => (filter === 'all' || c.status === filter) && (!q || `${c.title} ${c.channel}`.toLowerCase().includes(q)));
    $('#cvList').innerHTML = list.length ? list.map((c) => `<div class="cv-row" data-cv="${esc(c.id)}"><img src="https://i.ytimg.com/vi/${esc(c.id)}/default.jpg" alt="" loading="lazy" width="80" height="60">
      <div class="cv-t"><b dir="ltr">${esc(c.title)}</b><div class="tiny muted">${esc(c.channel || '')}${c.users ? ` · أضافه ${c.users} مستخدم` : ''} · <a href="https://www.youtube.com/watch?v=${esc(c.id)}" target="_blank" rel="noopener">فتح</a></div></div>
      <span class="chip ${ST[c.status][1]}">${ST[c.status][0]}</span>
      ${c.status === 'published' ? `<span class="chip">${esc(c.category)}</span><button class="btn bad sm" data-cv-act="unpublish" type="button">إزالة</button>`
        : `<select class="input" data-cat-sel style="max-width:130px">${opts(c.category)}</select><button class="btn good sm" data-cv-act="publish" type="button">نشر ✓</button>${c.status === 'queued' ? '<button class="btn bad sm" data-cv-act="reject" type="button">رفض</button>' : ''}`}</div>`).join('') : '<p class="muted">لا توجد مقاطع.</p>';
  };
  app.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; app.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('good', x === b)); draw(); }));
  app.querySelector('[data-f="all"]').classList.add('good');
  $('#cvQ').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  $('#cvPlus').addEventListener('click', () => { const f = $('#cvForm'); f.style.display = f.style.display === 'none' ? 'grid' : 'none'; if (f.style.display === 'grid') $('#cvUrl').focus(); });
  $('#cvAdd').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { await api('POST', '/api/admin/curated/add', { url: $('#cvUrl').value, category: $('#cvCat').value }); toast('انضاف ونشر ✓'); curated(); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
  });
  $('#cvList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cv-act]'); if (!b) return;
    const row = b.closest('[data-cv]'); const id = row.dataset.cv; const act = b.dataset.cvAct;
    b.disabled = true;
    try {
      let cat = row.querySelector('[data-cat-sel]')?.value;
      if (act === 'publish' && !clips.find((c) => c.id === id)?.status !== 'queued') { /* a clip people added: publish it directly */ }
      const inQueue = clips.find((c) => c.id === id)?.status === 'queued';
      if (act === 'publish' && !inQueue) await api('POST', '/api/admin/curated/add', { url: `https://www.youtube.com/watch?v=${id}`, category: cat });
      else await api('POST', `/api/admin/curated/${act}`, act === 'publish' ? { id, category: cat } : { id });
      toast('تم ✓'); curated();
    } catch (err) { b.disabled = false; toast(err.message); }
  });
  draw();
}

// 🎟️ discount codes: two kinds — free days, or a price cut (%) — with a use limit, on/off, and how many times each was used
async function promos() {
  const { codes, plans = [], min_bill: minBill = 5 } = await api('GET', '/api/admin/promos');
  // a price cut that would take a plan under the gateway's minimum bill: that plan stays at the minimum
  const under = (pc) => plans.filter((p) => p.price * (100 - pc) / 100 < minBill && p.price > minBill).map((p) => `${p.name}: ${p.price} ← ${minBill}`);
  const warnText = (kind, pc) => (kind === 'percent' && pc >= 1 && under(pc).length ? `⚠️ هذا الخصم ينزل تحت الحد الأدنى للدفع (${minBill} ريال)، فيوقف عند ${minBill}: ${under(pc).join(' · ')}` : '');
  const row = (c = {}) => {
    const kind = c.kind === 'percent' ? 'percent' : 'days';
    return `<div class="row wrap" data-pr style="gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #eee">
    <input class="input en" data-f="code" value="${esc(c.code || '')}" placeholder="الكود" style="max-width:130px">
    <select class="input" data-f="kind" style="max-width:200px;min-width:170px"><option value="days" ${kind === 'days' ? 'selected' : ''}>🎁 أيام مجانية</option><option value="percent" ${kind === 'percent' ? 'selected' : ''}>🏷️ خصم على السعر</option></select>
    <span data-kind="days" ${kind === 'days' ? '' : 'hidden'}><input class="input" data-f="days" type="number" min="0" max="365" value="${esc(c.days ?? 30)}" style="max-width:90px"> <span class="tiny muted">يوم (٠ = غير منتهي)</span></span>
    <span data-kind="percent" ${kind === 'percent' ? '' : 'hidden'}><input class="input" data-f="percent" type="number" min="1" max="99" value="${esc(c.percent || 20)}" style="max-width:90px"> <span class="tiny muted">٪ خصم</span></span>
    <input class="input" data-f="per_account" type="number" min="0" value="${esc(c.per_account ?? 1)}" style="max-width:90px"><span class="tiny muted">مرات لكل حساب (٠ = بلا حد)</span>
    <input class="input" data-f="limit" type="number" min="0" value="${esc(c.limit ?? 0)}" style="max-width:110px"><span class="tiny muted">حد (٠ = بدون حد)</span>
    <label class="tiny"><input type="checkbox" data-f="active" ${c.active === false ? '' : 'checked'}> مفعّل</label>
    <span class="chip">استُخدم ${c.used ?? 0}${c.limit ? ` من ${c.limit}` : ''}</span>
    <button class="btn bad sm" data-pr-del type="button">حذف</button>
    <p class="tiny" data-warn style="flex-basis:100%;margin:0;color:#b45309">${esc(warnText(kind, Number(c.percent) || 0))}</p></div>`;
  };
  shell(`<h1>أكواد الخصم</h1>
    <section class="card"><p class="muted small">اختاري نوع كل كود: <b>🎁 أيام مجانية</b> (يبدأ الاشتراك مباشرة بعدد الأيام) أو <b>🏷️ خصم على السعر</b> (نسبة تنقص من سعر الاشتراك عند الدفع، ويُحسب الكود مستخدم بعد نجاح الدفع فقط). <b>تنبيه:</b> أقل مبلغ تقبله بوابة الدفع ٥ ريال، فالخصم على الشهري (٦ ريال) ما ينزل عن ٥. للخصم الكبير استخدمي الأيام المجانية.</p>
      <div id="prList">${codes.map((c) => row(c)).join('')}</div>
      <div class="row" style="gap:8px;margin-top:10px"><button class="btn" id="prAdd" type="button">＋ كود جديد</button><button class="btn good" id="prSave" type="button">حفظ الأكواد</button></div>
    </section>`);
  const list = app.querySelector('#prList');
  app.querySelector('#prAdd').addEventListener('click', () => list.insertAdjacentHTML('beforeend', row({ kind: 'days', days: 30, limit: 0, per_account: 1, active: true })));
  list.addEventListener('click', (e) => { if (e.target.matches('[data-pr-del]')) e.target.closest('[data-pr]').remove(); });
  const refreshWarn = (r) => { r.querySelector('[data-warn]').textContent = warnText(r.querySelector('[data-f=kind]').value, Number(r.querySelector('[data-f=percent]').value)); };
  list.addEventListener('change', (e) => { // the kind picks which box shows: days or percent
    const r = e.target.closest('[data-pr]');
    if (!r) return;
    if (e.target.matches('[data-f=kind]')) {
      r.querySelector('[data-kind=days]').hidden = e.target.value !== 'days';
      r.querySelector('[data-kind=percent]').hidden = e.target.value !== 'percent';
    }
    refreshWarn(r);
  });
  list.addEventListener('input', (e) => { if (e.target.matches('[data-f=percent]')) refreshWarn(e.target.closest('[data-pr]')); });
  app.querySelector('#prSave').addEventListener('click', async () => {
    const rows = [...list.querySelectorAll('[data-pr]')].map((r) => ({
      code: r.querySelector('[data-f=code]').value.trim(),
      kind: r.querySelector('[data-f=kind]').value,
      days: Number(r.querySelector('[data-f=days]').value),
      percent: Number(r.querySelector('[data-f=percent]').value),
      per_account: Number(r.querySelector('[data-f=per_account]').value) || 0,
      limit: Number(r.querySelector('[data-f=limit]').value) || 0,
      active: r.querySelector('[data-f=active]').checked,
    }));
    try {
      await api('PUT', '/api/admin/promos', { codes: rows });
      const w = rows.filter((r) => r.kind === 'percent' && warnText('percent', r.percent)).map((r) => r.code);
      toast(w.length ? `انحفظت ✓ — تنبيه: ${w.join('، ')} ينزل تحت ${minBill} ريال، فيوقف عند ${minBill}` : 'انحفظت الأكواد ✓');
      promos();
    } catch (err) { toast(err.message); }
  });
}

// 📣 a message to everybody: the learners see it once when they open the site
async function notices() {
  const { notices: list, audiences } = await api('GET', '/api/admin/notices');
  const now = new Date();
  shell(`<h1>الرسائل <span class="muted tiny">أرسلي أي رسالة للكل</span></h1>
    <div class="cols">
      <section class="card" style="display:grid;gap:12px"><h2>رسالة جديدة</h2>
        <label class="f">العنوان <small id="tCount">0 / 80</small><input class="input" id="nTitle" maxlength="80" placeholder="مثال: ميزة جديدة 🎉"></label>
        <label class="f">النص <small id="bCount">0 / 600</small><textarea class="input" id="nBody" rows="5" maxlength="600" placeholder="اكتبي الرسالة هنا…"></textarea></label>
        <label class="f">رابط عند الضغط <small>اختياري: رابط https أو صفحة داخل الموقع مثل #/words</small><input class="input en" id="nLink" dir="ltr" placeholder="https://… أو #/words"></label>
        <div class="row" style="gap:12px;flex-wrap:wrap">
          <label class="f" style="flex:1;min-width:150px">لمن؟<select class="input" id="nAud">${Object.entries(audiences).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
          <label class="f" style="flex:1;min-width:120px">تبقى ظاهرة (أيام)<input class="input num" id="nDays" type="number" min="1" max="365" value="14"></label></div>
        <div><button class="btn primary" id="nSend" type="button">إرسال 📣</button></div>
        <p class="tiny muted" style="margin:0">كل شخص يشوفها مرة وحدة لما يفتح الموقع. اللي سجّل بعد إرسالها ما تطلع له.</p></section>
      <section class="card" aria-label="معاينة"><h2>المعاينة</h2><div class="nt-prev" id="nPrev"><div class="nt-ic">📣</div><b id="pT">العنوان</b><p id="pB">نص الرسالة</p><span class="btn sm primary" id="pL" hidden>فتح</span></div></section>
    </div>
    <section class="card scroll"><h2>المرسلة (${list.length})</h2>${list.length ? `<table><tr><th>العنوان</th><th>لمن</th><th>أُرسلت</th><th>شافوها</th><th>الحالة</th><th></th></tr>
      ${list.map((n) => `<tr data-n="${n.id}"><td><b>${esc(n.title)}</b><div class="tiny muted">${esc(String(n.body).slice(0, 90))}</div></td><td>${esc(audiences[n.audience] || n.audience)}</td><td class="num">${esc(date(n.created_at))}</td><td class="num">${n.seen}</td>
      <td><span class="chip ${n.active ? 'good' : ''}">${n.active ? 'ظاهرة' : 'منتهية'}</span></td><td><button class="btn sm bad" data-nd>حذف</button></td></tr>`).join('')}</table>` : '<p class="muted">ما أرسلتي رسائل بعد.</p>'}</section>`);
  const upd = () => {
    $('#tCount').textContent = `${$('#nTitle').value.length} / 80`; $('#bCount').textContent = `${$('#nBody').value.length} / 600`;
    $('#pT').textContent = $('#nTitle').value || 'العنوان'; $('#pB').textContent = $('#nBody').value || 'نص الرسالة'; $('#pL').hidden = !$('#nLink').value.trim();
  };
  ['#nTitle', '#nBody', '#nLink'].forEach((q) => $(q).addEventListener('input', upd));
  let armed = null;
  $('#nSend').addEventListener('click', async (e) => {
    if (!$('#nTitle').value.trim() || !$('#nBody').value.trim()) return toast('اكتبي العنوان والنص');
    const b = e.currentTarget;
    if (!armed) { b.textContent = 'أكيد؟ تنرسل للكل الحين'; armed = setTimeout(() => { b.textContent = 'إرسال 📣'; armed = null; }, 4000); return; }
    clearTimeout(armed); b.disabled = true;
    try { await api('POST', '/api/admin/notices', { title: $('#nTitle').value, body: $('#nBody').value, link: $('#nLink').value, audience: $('#nAud').value, days: Number($('#nDays').value) }); toast('انرسلت ✓'); notices(); } catch (err) { toast(err.message); b.disabled = false; armed = null; b.textContent = 'إرسال 📣'; }
  });
  app.querySelectorAll('[data-nd]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('تحذفين هذي الرسالة؟')) return;
    try { await api('DELETE', `/api/admin/notices/${b.closest('[data-n]').dataset.n}`); notices(); } catch (err) { toast(err.message); }
  }));
}

// 📖 the dictionary: search any word and correct its meaning by hand (a hand-corrected meaning is never changed by the automatic check)
async function words() {
  shell(`<h1>القاموس والمعاني</h1>
    <p class="muted tiny" style="margin:0">ابحثي عن أي كلمة (إنجليزي أو عربي) وعدّلي معناها. التعديل يسري على كل المستخدمين، ويُقفل: الفحص الآلي ما يغيّره بعدها.</p>
    <input class="input en" id="wq" type="search" dir="ltr" placeholder="ابحثي: along, across, …" aria-label="بحث عن كلمة" autofocus>
    <section class="card" id="wlist"><p class="muted">اكتبي كلمة، أو شوفي آخر الكلمات المضافة.</p></section>`);
  const LV = ['', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  const draw = async () => {
    const { words: list } = await api('GET', `/api/admin/words?q=${encodeURIComponent($('#wq').value)}`);
    $('#wlist').innerHTML = list.length ? list.map((w) => `<div class="w-row" data-w="${w.id}">
      <div class="w-term"><b class="en" dir="ltr">${esc(w.term)}</b> <span class="tiny muted">${esc(w.part_of_speech || '')}</span>
        <span class="chip ${Number(w.meaning_checked) ? 'good' : ''}">${Number(w.meaning_checked) ? 'مدقَّق' : 'لم يُدقَّق'}</span><span class="chip">${esc(w.origin || '')}</span></div>
      <input class="input" data-ar value="${esc(w.arabic || '')}" aria-label="المعنى">
      <select class="input" data-lv aria-label="المستوى">${LV.map((l) => `<option ${l === (w.level || '') ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn sm good" data-save type="button">حفظ</button></div>`).join('') : '<p class="muted">ما لقيت شي.</p>';
  };
  let t = 0;
  $('#wq').addEventListener('input', () => { clearTimeout(t); t = setTimeout(draw, 250); });
  $('#wlist').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-save]'); if (!b) return;
    const row = b.closest('[data-w]'); b.disabled = true;
    try { await api('PUT', `/api/admin/words/${row.dataset.w}`, { arabic: row.querySelector('[data-ar]').value, level: row.querySelector('[data-lv]').value }); toast('تم الحفظ ✓'); draw(); } catch (err) { toast(err.message); b.disabled = false; }
  });
  draw();
}

// ⚙️ the settings: drawn from the server's one list (type, limits, default) — a new setting appears here by itself
async function config() {
  const { groups } = await api('GET', '/api/admin/config');
  const field = (i) => {
    const id = `cfg-${i.key.replace(/\./g, '-')}`;
    const ctl = i.type === 'bool'
      ? `<label class="sw"><input type="checkbox" id="${id}" ${i.value ? 'checked' : ''}><i></i><span>${i.value ? 'شغّال' : 'مطفي'}</span></label>`
      : i.type === 'int' || i.type === 'num' ? `<input class="input num" id="${id}" type="number" min="${i.min}" max="${i.max}" step="${i.type === 'num' ? '0.01' : '1'}" value="${esc(i.value)}">`
        : i.type === 'longtext' ? `<textarea class="input" id="${id}" rows="3" maxlength="${i.max || 300}">${esc(i.value)}</textarea>`
          : `<input class="input en" dir="ltr" id="${id}" value="${esc(i.value)}" maxlength="${i.max || 200}" placeholder="${esc(i.def || '')}">`;
    return `<div class="cfg" data-k="${esc(i.key)}" data-t="${i.type}"><div class="cfg-h"><b>${esc(i.label)}</b>${i.changed ? '<span class="chip warn">معدَّل</span>' : ''}</div>
      <p class="tiny muted" style="margin:0 0 6px">${esc(i.help || '')}</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">${ctl}${i.type !== 'bool' ? '<button class="btn sm good" data-cs type="button">حفظ</button>' : ''}${i.changed ? '<button class="btn sm" data-cr type="button">رجّعه للافتراضي</button>' : ''}
        <span class="tiny muted">الافتراضي: <span class="num">${esc(i.def === '' ? '—' : i.def === true ? 'شغّال' : i.def === false ? 'مطفي' : i.def)}</span>${i.type === 'int' || i.type === 'num' ? ` · من ${i.min} إلى ${i.max}` : ''}</span></div></div>`;
  };
  shell(`<h1>الذكاء والموقع <span class="muted tiny">التعديل يسري خلال ثواني، بدون رفعة</span></h1>
    ${groups.map((g) => `<section class="card" style="display:grid;gap:16px"><h2>${esc(g.title)}</h2>${g.items.map(field).join('')}</section>`).join('')}`);
  const send = async (key, value, ok = 'تم ✓') => { try { await api('PUT', '/api/admin/config', { key, value }); toast(ok); config(); } catch (err) { toast(err.message); config(); } };
  app.querySelectorAll('.cfg').forEach((box) => {
    const key = box.dataset.k;
    const input = box.querySelector('input,textarea');
    if (box.dataset.t === 'bool') input.addEventListener('change', () => {
      if (!confirm(input.checked ? 'تشغيل هذا الإعداد الحين؟' : 'إطفاء هذا الإعداد الحين؟')) { input.checked = !input.checked; return; }
      send(key, input.checked);
    });
    box.querySelector('[data-cs]')?.addEventListener('click', () => send(key, box.dataset.t === 'int' || box.dataset.t === 'num' ? Number(input.value) : input.value));
    box.querySelector('[data-cr]')?.addEventListener('click', async () => { try { await api('DELETE', `/api/admin/config/${encodeURIComponent(key)}`); toast('رجع للافتراضي ✓'); config(); } catch (err) { toast(err.message); } });
  });
}

// 🖥️ one look at the whole system
async function system() {
  const s = await api('GET', '/api/admin/system');
  const pct = s.meanings.total ? Math.round((s.meanings.checked / s.meanings.total) * 100) : 100;
  const cr = s.credits;
  shell(`<h1>حالة النظام</h1>
    <div class="kpis">
      ${kpi(esc(s.app.version), 'نسخة الموقع')}${kpi(s.database.engine === 'postgres' ? 'Postgres' : 'SQLite', 'قاعدة البيانات')}
      ${kpi(s.ai.configured ? (s.ai.paused_by_owner ? 'موقوف منك' : s.ai.available ? 'شغّال' : 'متوقف مؤقتًا') : 'غير مفعّل', 'الذكاء الاصطناعي', s.ai.available ? '' : 'warn')}
      ${cr ? kpi(`${cr.left ?? '—'}`, `رصيد Netlify المتبقي (من ${cr.plan})`) : ''}
      ${kpi(s.counts.users, 'عملاء مسجّلون')}${kpi(s.counts.sources, 'مقاطع ونصوص')}${kpi(s.counts.notices, 'رسائل مرسلة')}</div>
    <section class="card"><h2>تدقيق المعاني</h2><p class="muted small" style="margin:0 0 8px">الكلمات اللي مرّت على فحص المعاني الدقيق: <b class="num">${s.meanings.checked}</b> من <b class="num">${s.meanings.total}</b> (${pct}٪). الباقي يتدقّق تدريجيًا لما المستخدمين يفتحون «كلماتي» والمقاطع.</p>
      <div class="bars"><div class="bar"><span></span><i style="width:${Math.max(2, pct)}%"></i><span class="num">${pct}٪</span></div></div></section>
    <section class="card"><h2>النموذج الحالي</h2><p class="num" style="margin:0">${esc(s.ai.model || '—')}</p>${s.ai.last_error ? `<p class="tiny" style="color:var(--bad)">آخر خطأ: ${esc(s.ai.last_error)}</p>` : ''}
      <p class="tiny muted">يتغيّر من «التحكم ← الذكاء والموقع».</p></section>`);
}

// 📜 every change made from the panel: who, what, the old and the new value
async function audit() {
  const { log } = await api('GET', '/api/admin/audit');
  const show = (v) => (v === undefined || v === null ? '' : typeof v === 'boolean' ? (v ? 'شغّال' : 'مطفي') : String(v).slice(0, 60));
  shell(`<h1>سجل التعديلات</h1>
    <section class="card scroll">${log.length ? `<table><tr><th>متى</th><th>مين</th><th>شنو</th><th>كان</th><th>صار</th></tr>
      ${log.map((l) => `<tr><td class="num">${esc(String(l.at).slice(0, 16).replace('T', ' '))}</td><td>${esc(l.by)}</td><td>${esc(l.what)}</td><td class="tiny">${esc(show(l.from))}</td><td class="tiny">${esc(show(l.to))}</td></tr>`).join('')}</table>` : '<p class="muted">ما فيه تعديلات بعد.</p>'}</section>`);
}

// 💬 the learners' opinions («اقتراحاتكم») — they reach the panel as they are sent
async function feedback() {
  const { items } = await api('GET', '/api/admin/feedback');
  let seen = 0; try { seen = Number(localStorage.getItem('ad.fbSeen')) || 0; } catch { /* no storage */ }
  const top = items.reduce((m, f) => Math.max(m, f.id), 0);
  shell(`<h1>الآراء <span class="muted tiny">(${items.length}${items.filter((f) => f.id > seen).length ? ` · جديد ${items.filter((f) => f.id > seen).length}` : ''})</span></h1>
    <p class="muted tiny" style="margin:0">كل رأي يرسله مستخدم من «اقتراحاتكم» يوصلك هنا، ونسخة على الإيميل لو الإيميل مفعّل.</p>
    ${items.length ? items.map((f) => `<section class="card fb ${f.id > seen ? 'new' : ''}"><div class="row" style="justify-content:space-between;gap:8px"><b>${esc(f.name || f.username || 'زائر')}${f.id > seen ? ' <span class="chip warn">جديد</span>' : ''}</b><span class="tiny muted num">${esc(String(f.created_at).slice(0, 16).replace('T', ' '))}</span></div>
      <p style="white-space:pre-wrap;margin:6px 0">${esc(f.message)}</p><div class="tiny muted">${f.page ? `الصفحة: ${esc(f.page)}` : ''}${f.contact ? ` · للتواصل: <span class="num">${esc(f.contact)}</span>` : ''}</div></section>`).join('') : '<section class="card"><p class="muted">ما وصلك رأي بعد.</p></section>'}`);
  try { localStorage.setItem('ad.fbSeen', String(top)); } catch { /* no storage */ }
}

// 📺 the channels suggested in «أضف»: arrange the fields and the channels in each, edit, add, remove; «الافتراضي» brings the built-in list back
async function suggested() {
  const { fields: saved } = await api('GET', '/api/admin/suggested');
  const { FIELDS } = await import('./add/channel-fields.js');
  let fields = JSON.parse(JSON.stringify(saved || FIELDS));
  let open = fields[0]?.k;
  const mv = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
  const LV = { 1: 'سهل', 2: 'متوسط', 3: 'صعب' };
  const draw = () => {
    shell(`<h1>قنوات «أضف» المقترحة</h1>
      <p class="muted tiny" style="margin:0">${saved ? 'ترتيبك الخاص مطبّق على كل المستخدمين.' : 'الحين الموقع يعرض القائمة الافتراضية. أي تعديل تحفظينه يصير هو المعروض لكل المستخدمين.'} الأسهم ⬆⬇ تغيّر الترتيب. اسم القناة والـ@handle من يوتيوب (مثل <span class="en-inline">TED</span>)، والموقع يتأكد منها ويخفي غير الموجودة.</p>
      <div class="row wrap" style="gap:8px"><button class="btn good" id="sgSave" type="button">💾 حفظ وتطبيق</button><button class="btn" id="sgAddF" type="button">＋ مجال جديد</button><button class="btn bad sm" id="sgReset" type="button">↺ الافتراضي</button></div>
      ${fields.map((f, i) => `<section class="card sg-f" data-f="${i}" style="display:grid;gap:8px">
        <div class="row" style="gap:6px;align-items:center"><button class="btn sm ghost" data-fo type="button" aria-expanded="${f.k === open}">${f.k === open ? '▾' : '◂'}</button><input class="input" data-fn value="${esc(f.n)}" style="flex:1;min-width:120px" aria-label="اسم المجال"><span class="chip">${f.c.length}</span>
          <button class="btn sm ghost" data-fm="-1" type="button" aria-label="أعلى">⬆</button><button class="btn sm ghost" data-fm="1" type="button" aria-label="أسفل">⬇</button><button class="btn sm bad" data-fd type="button" aria-label="حذف المجال">✕</button></div>
        ${f.k === open ? `<div class="sg-list">${f.c.map((c, j) => `<div class="row sg-c" data-c="${j}" style="gap:6px;flex-wrap:wrap;align-items:center"><input class="input" data-cn value="${esc(c[0])}" placeholder="اسم القناة" style="flex:1;min-width:120px"><input class="input en" data-ch dir="ltr" value="${esc(c[1])}" placeholder="handle" style="flex:1;min-width:110px">
          <select class="input" data-cl style="max-width:88px">${[1, 2, 3].map((l) => `<option value="${l}" ${Number(c[2]) === l ? 'selected' : ''}>${LV[l]}</option>`).join('')}</select><input class="input" data-ct value="${esc(c[3] || '')}" placeholder="وصف قصير" style="flex:2;min-width:140px">
          <button class="btn sm ghost" data-cm="-1" type="button">⬆</button><button class="btn sm ghost" data-cm="1" type="button">⬇</button><button class="btn sm bad" data-cd type="button">✕</button></div>`).join('')}
          <button class="btn sm" data-ca type="button">＋ قناة</button></div>` : ''}</section>`).join('')}`);
    app.querySelectorAll('.sg-f').forEach((el) => {
      const i = Number(el.dataset.f); const f = fields[i];
      el.querySelector('[data-fo]').addEventListener('click', () => { open = open === f.k ? null : f.k; draw(); });
      el.querySelector('[data-fn]').addEventListener('change', (e) => { f.n = e.target.value; });
      el.querySelectorAll('[data-fm]').forEach((b) => b.addEventListener('click', () => { mv(fields, i, Number(b.dataset.fm)); draw(); }));
      el.querySelector('[data-fd]').addEventListener('click', () => { if (!confirm(`تحذفين مجال «${f.n}» بكل قنواته؟`)) return; fields.splice(i, 1); draw(); });
      el.querySelector('[data-ca]')?.addEventListener('click', () => { f.c.push(['', '', 2, '']); draw(); });
      el.querySelectorAll('.sg-c').forEach((row) => {
        const j = Number(row.dataset.c); const c = f.c[j];
        row.querySelector('[data-cn]').addEventListener('change', (e) => { c[0] = e.target.value; });
        row.querySelector('[data-ch]').addEventListener('change', (e) => { c[1] = e.target.value.replace(/^@/, '').trim(); });
        row.querySelector('[data-cl]').addEventListener('change', (e) => { c[2] = Number(e.target.value); });
        row.querySelector('[data-ct]').addEventListener('change', (e) => { c[3] = e.target.value; });
        row.querySelectorAll('[data-cm]').forEach((b) => b.addEventListener('click', () => { mv(f.c, j, Number(b.dataset.cm)); draw(); }));
        row.querySelector('[data-cd]').addEventListener('click', () => { f.c.splice(j, 1); draw(); });
      });
    });
    $('#sgAddF').addEventListener('click', () => { const n = prompt('اسم المجال الجديد'); if (!n?.trim()) return; const k = `f${Date.now().toString(36)}`; fields.push({ k, n: n.trim(), c: [] }); open = k; draw(); });
    $('#sgSave').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try { const r = await api('PUT', '/api/admin/suggested', { fields }); toast('تم الحفظ، صار معروضًا لكل المستخدمين ✓'); fields = r.fields; suggested(); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
    });
    $('#sgReset').addEventListener('click', async () => {
      if (!confirm('ترجعين القائمة الافتراضية وتحذفين ترتيبك؟')) return;
      try { await api('DELETE', '/api/admin/suggested'); toast('رجعت القائمة الافتراضية'); suggested(); } catch (err) { toast(err.message); }
    });
  };
  draw();
}

// 💵 sales and profit — filled by itself from the payments (TuwaiqPay); a sale paid in cash can still be added by hand below
let finRange = 'month';
async function finance() {
  const { sales, period: p } = await api('GET', `/api/admin/finance?range=${finRange}`);
  const plans = Object.entries(p.by_plan).map(([n, v]) => `${esc(n)}: ${v.n} (${v.sum.toFixed(2)})`).join(' · ') || '—';
  shell(`<h1>المبيعات والأرباح</h1>
    <div class="row wrap" style="gap:8px">${p.ranges.map(([id, label]) => `<button type="button" class="btn sm ${id === p.range ? 'primary' : ''}" data-range="${id}">${esc(label)}</button>`).join('')}</div>
    <div class="kpis">
      <div class="kpi"><b class="num">${p.revenue.toFixed(2)}</b><span>إجمالي المبيعات (ريال)<small>${p.payments} دفعة · ${plans}</small></span></div>
      <div class="kpi"><b class="num">${p.payers}</b><span>مشتركون دفعوا<small>منهم ${p.new_payers} جدد (أول دفعة)</small></span></div>
      <div class="kpi"><b class="num">${p.new_accounts}</b><span>حسابات جديدة مسجّلة</span></div>
      <div class="kpi"><b class="num">${p.subscribers_now}</b><span>المشتركون الآن<small>${p.trials_now} تجريبي</small></span></div>
      <div class="kpi"><b class="num">${p.commission.toFixed(2)}</b><span>عمولات الفريق (مستحقة)<small>محوّل منها ${p.paid_out.toFixed(2)}</small></span></div>
      <div class="kpi"><b class="num">${p.ai_sar.toFixed(2)}</b><span>تكلفة الذكاء الاصطناعي (ريال)<small>$${p.ai_usd.toFixed(2)} × ${p.rate}</small></span></div>
      <a class="kpi lk big net" href="#m/subscribers"><b class="num">${p.net.toFixed(2)}</b><span>الصافي التقريبي (ريال)<small>مبيعات − عمولات − ذكاء (قبل رسوم بوابة الدفع)</small></span><i aria-hidden="true">‹</i></a></div>
    <p class="muted tiny" style="margin:0">المبيعات تُسجَّل تلقائيًا لما تصل دفعة من طويق باي، وكل الأرقام حقيقية. لو استلمتِ مبلغًا بطريقة ثانية (تحويل أو كاش) سجّليه من الأسفل.</p>
    <section class="card" style="display:grid;gap:10px"><h2 style="margin:0">تسجيل بيعة</h2>
      <div class="row" style="gap:8px;flex-wrap:wrap"><input class="input num" id="sAmt" type="number" min="1" step="0.01" placeholder="المبلغ بالريال" style="max-width:150px"><input class="input" id="sWho" placeholder="العميل" style="flex:1;min-width:120px"><input class="input" id="sPlan" placeholder="الخطة (شهري…)" style="max-width:150px"><input class="input num" id="sDate" type="date" value="${new Date().toISOString().slice(0, 10)}" style="max-width:160px"></div>
      <div class="row" style="gap:8px"><input class="input" id="sNote" placeholder="ملاحظة (اختياري)" style="flex:1"><button class="btn good" id="sAdd" type="button">تسجيل</button></div></section>
    <section class="card scroll"><h2>السجل</h2>${sales.length ? `<table><tr><th>التاريخ</th><th>العميل</th><th>الخطة</th><th>المبلغ</th><th>ملاحظة</th><th></th></tr>
      ${sales.map((x) => `<tr data-s="${x.id}"><td class="num">${esc(x.date)}</td><td>${esc(x.who)}${x.auto ? ' <span class="chip good">تلقائي</span>' : ''}</td><td>${esc(x.plan)}</td><td class="num">${x.amount.toFixed(2)}</td><td class="tiny">${esc(x.note)}</td><td><button class="btn sm bad" data-sd type="button">حذف</button></td></tr>`).join('')}</table>` : '<p class="muted">ما سجلتي مبيعات بعد.</p>'}</section>`);
  app.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => { finRange = b.dataset.range; finance(); }));
  $('#sAdd').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { await api('POST', '/api/admin/finance/sales', { amount: Number($('#sAmt').value), who: $('#sWho').value, plan: $('#sPlan').value, date: $('#sDate').value, note: $('#sNote').value }); toast('تم التسجيل ✓'); finance(); } catch (err) { toast(err.message); e.currentTarget.disabled = false; }
  });
  app.querySelectorAll('[data-sd]').forEach((b) => b.addEventListener('click', async () => { if (!confirm('تحذفين هذي البيعة؟')) return; try { await api('DELETE', `/api/admin/finance/sales/${b.closest('[data-s]').dataset.s}`); finance(); } catch (err) { toast(err.message); } }));
}

const VIEWS = { overview, users, team, payouts, settings, curated, suggested, promos, notices, words, config, system, audit, feedback, finance };
async function load() {
  try {
    const t = fromHash();
    const m = t.match(/^(m|u)\/(.+)$/);
    if (m) { tab = t; await (m[1] === 'm' ? metricPage(m[2]) : userPage(m[2])); return; }
    if (VIEWS[t]) tab = t;
    if (tab !== 'overview' && !pendingCount) { try { pendingCount = (await api('GET', '/api/admin/payouts')).payouts.filter((p) => p.status === 'pending').length; } catch { /* the view below reports it */ } }
    await VIEWS[tab]();
  } catch (err) {
    app.innerHTML = `<div class="card gate"><h1>لوحة التحكم</h1><p class="muted">${err.status === 401 ? 'سجّل الدخول من الموقع بحساب المسؤول أولًا.' : esc(err.message)}</p><p><a class="btn" href="/">← الموقع</a></p></div>`;
  }
}
window.addEventListener('hashchange', () => { load(); });
load();
