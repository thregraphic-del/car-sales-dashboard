// The owner's panel (/admin.html): numbers, customers, the team and payouts, prices and contact details.
// It talks to /api/admin/* which only the administrator account can use. Nothing here runs in the background.
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const riyal = (c) => `${(Number(c || 0) / 100).toLocaleString('en', { maximumFractionDigits: 2 })} ريال`;
const usd = (v) => `$${Number(v || 0).toFixed(2)}`;
const date = (iso) => String(iso || '').slice(0, 10);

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
  ['home', '🏠 الرئيسية', [['overview', 'نظرة عامة']]],
  ['people', '👥 العملاء', [['users', 'العملاء']]],
  ['money', '💰 المال', [['promos', '🎟️ الأكواد'], ['team', 'الفريق'], ['payouts', 'طلبات التحويل'], ['settings', 'الأسعار والتواصل']]],
  ['content', '📚 المحتوى', [['curated', '🎬 المقاطع'], ['words', '📖 القاموس والمعاني']]],
  ['messages', '📣 الرسائل', [['notices', 'رسالة للكل']]],
  ['control', '⚙️ التحكم', [['config', 'الذكاء والموقع']]],
  ['system', '🖥️ النظام', [['system', 'الحالة'], ['audit', 'سجل التعديلات']]],
];
const TABS = SECTIONS.flatMap(([, , tabs]) => tabs);
const sectionOf = (t) => SECTIONS.find(([, , tabs]) => tabs.some(([k]) => k === t)) || SECTIONS[0];
const TASK_AR = { translate: 'ترجمة', summary: 'ملخص', recap: 'سوالف', words: 'كلمات', explain: 'شرح', forms: 'تصريف', synonyms: 'مرادفات', suggest: 'اقتراح', ar2en: 'عربي→إنجليزي' };
let tab = (location.hash || '').replace('#', '') || 'overview';
if (!TABS.some(([k]) => k === tab)) tab = 'overview';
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

const kpi = (n, label, cls = '') => `<div class="kpi ${cls}"><b class="${/[\u0600-\u06FF]/.test(String(n)) ? '' : 'num'}">${n}</b><span>${label}</span></div>`;

/* ------------------------------------------------------------------ views */
async function overview() {
  const o = await api('GET', '/api/admin/overview');
  pendingCount = o.team.pending_requests;
  const max = Math.max(0.0001, ...o.ai.daily.map((d) => d.cost));
  const cr = o.credits;
  shell(`<h1>نظرة عامة</h1>
    <div class="kpis">
      ${kpi(o.users.total, 'عملاء مسجّلون')}${kpi(o.users.new7, 'جدد آخر ٧ أيام')}${kpi(o.users.guests, 'زوّار (ضيوف)')}
      ${kpi(o.content.sources, 'مقاطع ونصوص مضافة')}${kpi(o.content.saved_words, 'كلمات محفوظة')}
      ${kpi(usd(o.ai.today), 'تكلفة الذكاء الاصطناعي اليوم')}${kpi(usd(o.ai.month), 'تكلفته هذا الشهر')}
      ${cr ? kpi(`${cr.left ?? '—'}`, `رصيد Netlify المتبقي (من ${cr.plan})`) : ''}
    </div>
    <div class="kpis">
      ${kpi(o.team.members, 'أعضاء الفريق')}${kpi(o.team.referrals, 'سجّلوا بأكواد الفريق')}
      ${kpi(o.team.pending_requests, `طلبات تحويل معلّقة (${riyal(o.team.pending_cents)})`, o.team.pending_requests ? 'warn' : '')}${kpi(riyal(o.team.paid_cents), 'محوّل للفريق')}
    </div>
    <div class="cols">
      <section class="card"><h2>تكلفة الذكاء الاصطناعي آخر ١٤ يوم</h2>${o.ai.daily.length ? `<div class="bars">${o.ai.daily.map((d) => `<div class="bar"><span class="num">${d.day.slice(5)}</span><i style="width:${Math.max(2, (d.cost / max) * 100)}%"></i><span class="num">${usd(d.cost)}</span></div>`).join('')}</div>` : '<p class="muted">ما فيه استهلاك.</p>'}</section>
      <section class="card"><h2>هذا الشهر حسب النوع</h2>${o.ai.by_task.length ? `<div class="scroll"><table><tr><th>النوع</th><th>الطلبات</th><th>التكلفة</th></tr>${o.ai.by_task.map((t) => `<tr><td>${esc(TASK_AR[t.task] || t.task)}</td><td class="num">${t.calls}</td><td class="num">${usd(t.cost)}</td></tr>`).join('')}</table></div>` : '<p class="muted">ما فيه استهلاك.</p>'}</section>
    </div>`);
}

async function users() {
  const { users: list } = await api('GET', '/api/admin/users');
  const ROLE = { admin: 'مسؤول', guest: 'زائر', user: 'عميل' };
  shell(`<h1>العملاء <span class="muted tiny">(${list.length})</span></h1>
    <input class="input" id="uq" type="search" placeholder="ابحث بالاسم أو اسم المستخدم…" aria-label="بحث">
    <section class="card scroll"><table><tr><th>الاسم</th><th>المستخدم</th><th>النوع</th><th>الاشتراك</th><th>انضم</th><th>كلمات</th><th>مقاطع</th><th>ذكاء (الشهر)</th><th>إجراءات</th></tr>
    ${list.map((u) => `<tr data-u="${u.id}" data-q="${esc(`${u.name} ${u.username}`.toLowerCase())}"><td>${esc(u.name)}${u.blocked ? ' <span class="chip bad">موقوف</span>' : ''}</td><td class="num">${esc(u.username || '—')}</td>
      <td><span class="chip ${u.role === 'admin' ? 'good' : ''}">${ROLE[u.role] || esc(u.role)}</span></td>
      <td>${u.subscribed ? `<span class="chip good">مشترك</span><div class="tiny muted num">${esc(date(u.until))}</div>` : '<span class="muted tiny">—</span>'}</td>
      <td class="num">${esc(date(u.created_at))}</td><td class="num">${u.words}</td><td class="num">${u.sources}</td><td class="num">${usd(u.ai_month)}</td>
      <td>${u.role === 'admin' ? '' : `<div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" data-ua="grant" data-days="30">+٣٠ يوم</button>${u.subscribed ? '<button class="btn sm" data-ua="cancel">إلغاء اشتراك</button>' : ''}<button class="btn sm bad" data-ua="${u.blocked ? 'unblock' : 'block'}">${u.blocked ? 'تفعيل' : 'إيقاف'}</button></div>`}</td></tr>`).join('')}
    </table></section>`);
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

async function team() {
  const [{ members }, { settings }] = await Promise.all([api('GET', '/api/admin/team'), api('GET', '/api/admin/settings')]);
  const rule = settings.commission.value ? (settings.commission.mode === 'percent' ? `${settings.commission.value}٪ من اشتراك كل مشترك` : `${settings.commission.value} ريال عن كل مشترك`) : 'لم تُحدَّد العمولة بعد (من «الإعدادات»)';
  shell(`<h1>الفريق <span class="muted tiny">(${members.length})</span></h1>
    <p class="muted tiny" style="margin:0">قاعدة العمولة الحالية: <b>${esc(rule)}</b>. العمولة تُضاف يدويًا هنا لما يشترك أحد بكود العضو (الموقع الحين ما فيه دفع تلقائي). الحد الأدنى للتحويل ${settings.min_payout} ريال.</p>
    ${members.length ? members.map((m) => `<section class="card" data-m="${m.id}">
      <div class="row" style="justify-content:space-between"><div><b>${esc(m.name)}</b> <span class="chip num">${esc(m.code)}</span><div class="tiny muted"><span class="num">${esc(m.email)}</span> · <span class="num">+${esc(m.phone)}</span> · انضم ${date(m.joined)}</div></div>
        <div class="row"><span class="chip">سجّلوا: <b class="num">${m.referrals}</b></span><span class="chip good">إجمالي: ${riyal(m.earned)}</span><span class="chip">محوّل: ${riyal(m.paid)}</span><span class="chip warn">متاح: ${riyal(m.available)}</span>${m.pending ? `<span class="chip bad">معلّق: ${riyal(m.pending)}</span>` : ''}</div></div>
      <div class="row" style="margin-top:12px"><input class="input num" style="max-width:130px" type="number" step="0.01" placeholder="المبلغ بالريال" data-amt><input class="input" style="flex:1;min-width:160px" placeholder="ملاحظة (مثلًا: اشترك فلان)" data-note><button class="btn primary sm" data-credit="${m.id}">إضافة رصيد</button></div></section>`).join('') : '<section class="card muted">ما انضم أحد للفريق بعد. الرابط في الموقع: الإعدادات ← انضم لفريقنا.</section>'}`);
  app.querySelectorAll('[data-credit]').forEach((b) => b.addEventListener('click', async () => {
    const card = b.closest('[data-m]');
    const amount = Number($('[data-amt]', card).value);
    if (!amount) return toast('اكتب المبلغ');
    b.disabled = true;
    try { await api('POST', `/api/admin/team/${b.dataset.credit}/credit`, { amount, note: $('[data-note]', card).value }); toast('تمت الإضافة ✓'); team(); } catch (err) { toast(err.message); b.disabled = false; }
  }));
}

async function payouts() {
  const { payouts: list } = await api('GET', '/api/admin/payouts');
  pendingCount = list.filter((p) => p.status === 'pending').length;
  const ST = { pending: ['بانتظارك', 'warn'], paid: ['تم التحويل', 'good'], rejected: ['مرفوض', 'bad'] };
  shell(`<h1>طلبات التحويل</h1>
    <p class="muted tiny" style="margin:0">لما توافقين: حوّلي المبلغ من حسابك البنكي للعضو (رقمه أدناه)، ثم اضغط «تم التحويل». يوصله في حسابه شكر ودعوة لمضاعفة جهوده. الموقع ما يحوّل الفلوس بنفسه.</p>
    <section class="card scroll">${list.length ? `<table><tr><th>العضو</th><th>التواصل</th><th>المبلغ</th><th>التاريخ</th><th>الحالة</th><th></th></tr>
    ${list.map((p) => `<tr data-p="${p.id}"><td><b>${esc(p.name)}</b><div class="tiny muted num">${esc(p.code)}</div></td><td class="tiny num">+${esc(p.phone)}<br>${esc(p.email)}</td><td class="num"><b>${riyal(p.amount_cents)}</b></td><td class="num">${date(p.created_at)}</td>
      <td><span class="chip ${ST[p.status]?.[1] || ''}">${ST[p.status]?.[0] || esc(p.status)}</span>${p.note ? `<div class="tiny muted">${esc(p.note)}</div>` : ''}</td>
      <td>${p.status === 'pending' ? `<div class="row"><button class="btn good sm" data-act="paid">تم التحويل ✓</button><button class="btn bad sm" data-act="reject">رفض</button></div>` : ''}</td></tr>`).join('')}</table>` : '<p class="muted">ما فيه طلبات.</p>'}</section>`);
  app.querySelectorAll('[data-act]').forEach((b) => {
    let armed = null;
    b.addEventListener('click', async () => {
      // two taps: the first asks "are you sure"
      if (!armed) { const old = b.textContent; b.textContent = 'أكيد؟'; armed = setTimeout(() => { b.textContent = old; armed = null; }, 3500); return; }
      clearTimeout(armed);
      b.disabled = true;
      try { await api('POST', `/api/admin/payouts/${b.closest('[data-p]').dataset.p}`, { action: b.dataset.act, note: b.dataset.act === 'paid' ? 'حوّلنا لك المبلغ' : '' }); toast(b.dataset.act === 'paid' ? 'تم تسجيل التحويل ✓' : 'تم الرفض'); payouts(); } catch (err) { toast(err.message); b.disabled = false; }
    });
  });
}

async function settings() {
  const { settings: s } = await api('GET', '/api/admin/settings');
  const rows = [...s.pricing, { name: '', price: '', period: '', note: '' }];
  shell(`<h1>الإعدادات والأسعار</h1>
    <div class="cols">
      <section class="card" style="display:grid;gap:12px"><h2>عمولة الفريق</h2>
        <label class="f">طريقة الحساب<select class="input" id="cMode"><option value="fixed" ${s.commission.mode === 'fixed' ? 'selected' : ''}>مبلغ ثابت لكل مشترك (ريال)</option><option value="percent" ${s.commission.mode === 'percent' ? 'selected' : ''}>نسبة من الاشتراك (٪)</option></select></label>
        <label class="f">القيمة<input class="input num" id="cVal" type="number" min="0" step="0.5" value="${s.commission.value}"></label>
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
    <section class="card"><h2>السياسة والخصوصية والشروط</h2><p class="muted tiny" style="margin-top:0">تظهر للناس في صفحة «السياسة والخصوصية والشروط» من الإعدادات. اكتب فقرة وحدة، واتركي سطر فاضي بين الفقرات.</p>
      <label class="f">سياسة الخصوصية<textarea class="input" id="lgPriv" rows="10">${esc((s.legal || {}).privacy || '')}</textarea></label>
      <label class="f">الشروط والأحكام<textarea class="input" id="lgTerms" rows="10">${esc((s.legal || {}).terms || '')}</textarea></label></section>
    <section class="card"><h2>فيديو شرح الموقع</h2><p class="muted tiny" style="margin-top:0">رابط الفيديو من Google Drive (لازم يكون مشارك «أي شخص لديه الرابط»). يظهر زر الفيديو فوق في الموقع، وإذا فرغتيه يختفي الزر.</p>
      <label class="f">الرابط<input class="input en" id="hvUrl" dir="ltr" placeholder="https://drive.google.com/file/d/…" value="${esc(s.help_video || '')}"></label></section>
    <div><button class="btn primary" id="save">حفظ الإعدادات</button></div>`);
  $('#addRow').addEventListener('click', () => { $('#prices').insertAdjacentHTML('beforeend', '<div class="pr-row"><input class="input" data-k="name" placeholder="اسم الخطة"><input class="input num" data-k="price" type="number" min="0" step="0.5" placeholder="السعر (ريال)"><input class="input" data-k="period" placeholder="مثل: شهري"><input class="input" data-k="note" placeholder="ملاحظة"></div>'); });
  $('#save').addEventListener('click', async (e) => {
    const pricing = [...app.querySelectorAll('.pr-row')].map((r) => Object.fromEntries([...r.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value]))).filter((p) => p.name.trim());
    e.currentTarget.disabled = true;
    try {
      await api('PUT', '/api/admin/settings', { help_video: $('#hvUrl').value, legal: { privacy: $('#lgPriv').value, terms: $('#lgTerms').value }, commission: { mode: $('#cMode').value, value: Number($('#cVal').value) }, min_payout: Number($('#cMin').value), contact: { email: $('#ctMail').value, whatsapp: $('#ctWa').value, phone: $('#ctPh').value, instagram: $('#ctIg').value, tiktok: $('#ctTk').value, youtube: $('#ctYt').value, x: $('#ctX').value, snapchat: $('#ctSn').value, telegram: $('#ctTg').value, facebook: $('#ctFb').value }, pricing });
      toast('تم الحفظ ✓');
    } catch (err) { toast(err.message); }
    e.currentTarget.disabled = false;
  });
}

// 🎬 the shared videos: a learner's share waits here; publish it with a category (it shows to everyone), or take one down
async function curated() {
  const { queue, videos, categories } = await api('GET', '/api/admin/curated');
  const opts = (sel) => categories.map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
  shell(`<h1>المقاطع المقترحة <span class="muted tiny">(بانتظار المراجعة: ${queue.length})</span></h1>
    <section class="card"><h2>بانتظار النشر</h2>
      ${queue.length ? queue.map((q) => `<div class="row wrap" data-cv="${esc(q.id)}" style="gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #eee">
        <div style="flex:1;min-width:180px"><b dir="ltr">${esc(q.title)}</b><div class="tiny muted">${esc(q.channel || '')} · <a href="https://www.youtube.com/watch?v=${esc(q.id)}" target="_blank" rel="noopener">فتح</a></div></div>
        <select class="input" data-cat-sel style="max-width:160px">${opts(q.category)}</select>
        <button class="btn good sm" data-cv-act="publish">نشر ✓</button><button class="btn bad sm" data-cv-act="reject">رفض</button></div>`).join('') : '<p class="muted">ما فيه شي بانتظارك.</p>'}
    </section>
    <section class="card"><h2>المنشورة للكل (${videos.length})</h2>
      ${videos.length ? videos.map((v) => `<div class="row wrap" data-cv="${esc(v.id)}" style="gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #eee">
        <div style="flex:1;min-width:180px"><b dir="ltr">${esc(v.title)}</b><div class="tiny muted">${esc(v.channel || '')}</div></div>
        <span class="chip">${esc(v.category)}</span><button class="btn bad sm" data-cv-act="unpublish">إزالة</button></div>`).join('') : '<p class="muted">ما فيه مقاطع منشورة بعد.</p>'}
    </section>`);
  app.querySelectorAll('[data-cv-act]').forEach((b) => b.addEventListener('click', async () => {
    const row = b.closest('[data-cv]'); const id = row.dataset.cv; const act = b.dataset.cvAct;
    b.disabled = true;
    try {
      await api('POST', `/api/admin/curated/${act}`, act === 'publish' ? { id, category: row.querySelector('[data-cat-sel]').value } : { id });
      toast(act === 'publish' ? 'انتشر ✓' : 'تم'); curated();
    } catch (err) { b.disabled = false; toast(err.message); }
  }));
}

// 🎟️ discount codes: how many days each gives, a use limit, on/off, and how many times each was used
async function promos() {
  const { codes } = await api('GET', '/api/admin/promos');
  const row = (c = {}) => `<div class="row wrap" data-pr style="gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid #eee">
    <input class="input en" data-f="code" value="${esc(c.code || '')}" placeholder="الكود" style="max-width:130px">
    <input class="input" data-f="days" type="number" min="0" max="365" value="${esc(c.days ?? 30)}" style="max-width:90px"><span class="tiny muted">يوم (٠ = غير منتهي)</span>
    <input class="input" data-f="per_account" type="number" min="0" value="${esc(c.per_account ?? 1)}" style="max-width:90px"><span class="tiny muted">مرات لكل حساب (٠ = بلا حد)</span>
    <input class="input" data-f="limit" type="number" min="0" value="${esc(c.limit ?? 0)}" style="max-width:110px"><span class="tiny muted">حد (٠ = بدون حد)</span>
    <label class="tiny"><input type="checkbox" data-f="active" ${c.active === false ? '' : 'checked'}> مفعّل</label>
    <span class="chip">استُخدم ${c.used ?? 0}${c.limit ? ` من ${c.limit}` : ''}</span>
    <button class="btn bad sm" data-pr-del type="button">حذف</button></div>`;
  shell(`<h1>أكواد الخصم</h1>
    <section class="card"><p class="muted small">كل كود يعطي عدد أيام اشتراك مجانية. كل حساب يستخدم الكود مرة وحدة.</p>
      <div id="prList">${codes.map((c) => row(c)).join('')}</div>
      <div class="row" style="gap:8px;margin-top:10px"><button class="btn" id="prAdd" type="button">＋ كود جديد</button><button class="btn good" id="prSave" type="button">حفظ الأكواد</button></div>
    </section>`);
  const list = app.querySelector('#prList');
  app.querySelector('#prAdd').addEventListener('click', () => list.insertAdjacentHTML('beforeend', row({ days: 30, limit: 0, per_account: 1, active: true })));
  list.addEventListener('click', (e) => { if (e.target.matches('[data-pr-del]')) e.target.closest('[data-pr]').remove(); });
  app.querySelector('#prSave').addEventListener('click', async () => {
    const rows = [...list.querySelectorAll('[data-pr]')].map((r) => ({
      code: r.querySelector('[data-f=code]').value.trim(),
      days: Number(r.querySelector('[data-f=days]').value),
      per_account: Number(r.querySelector('[data-f=per_account]').value) || 0,
      limit: Number(r.querySelector('[data-f=limit]').value) || 0,
      active: r.querySelector('[data-f=active]').checked,
    }));
    try { await api('PUT', '/api/admin/promos', { codes: rows }); toast('انحفظت الأكواد ✓'); promos(); } catch (err) { toast(err.message); }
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
      : i.type === 'int' ? `<input class="input num" id="${id}" type="number" min="${i.min}" max="${i.max}" value="${esc(i.value)}">`
        : i.type === 'longtext' ? `<textarea class="input" id="${id}" rows="3" maxlength="${i.max || 300}">${esc(i.value)}</textarea>`
          : `<input class="input en" dir="ltr" id="${id}" value="${esc(i.value)}" maxlength="${i.max || 200}" placeholder="${esc(i.def || '')}">`;
    return `<div class="cfg" data-k="${esc(i.key)}" data-t="${i.type}"><div class="cfg-h"><b>${esc(i.label)}</b>${i.changed ? '<span class="chip warn">معدَّل</span>' : ''}</div>
      <p class="tiny muted" style="margin:0 0 6px">${esc(i.help || '')}</p>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">${ctl}${i.type !== 'bool' ? '<button class="btn sm good" data-cs type="button">حفظ</button>' : ''}${i.changed ? '<button class="btn sm" data-cr type="button">رجّعه للافتراضي</button>' : ''}
        <span class="tiny muted">الافتراضي: <span class="num">${esc(i.def === '' ? '—' : i.def === true ? 'شغّال' : i.def === false ? 'مطفي' : i.def)}</span>${i.type === 'int' ? ` · من ${i.min} إلى ${i.max}` : ''}</span></div></div>`;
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
    box.querySelector('[data-cs]')?.addEventListener('click', () => send(key, box.dataset.t === 'int' ? Number(input.value) : input.value));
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

const VIEWS = { overview, users, team, payouts, settings, curated, promos, notices, words, config, system, audit };
async function load() {
  try {
    if (tab !== 'overview' && !pendingCount) { try { pendingCount = (await api('GET', '/api/admin/payouts')).payouts.filter((p) => p.status === 'pending').length; } catch { /* the view below reports it */ } }
    await VIEWS[tab]();
  } catch (err) {
    app.innerHTML = `<div class="card gate"><h1>لوحة التحكم</h1><p class="muted">${err.status === 401 ? 'سجّل الدخول من الموقع بحساب المسؤول أولًا.' : esc(err.message)}</p><a class="btn primary" href="/" style="display:inline-block;text-decoration:none">فتح الموقع</a></div>`;
  }
}
window.addEventListener('hashchange', () => { const t = location.hash.replace('#', ''); if (VIEWS[t] && t !== tab) { tab = t; load(); } });
load();
