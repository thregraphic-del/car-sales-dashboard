import { api } from '../api.js';
import { state, grammarOn, applyGrammarMode } from '../state.js';
import { esc, icon, toast, num, openModal, closeModal, applyTheme } from '../ui.js';
import { refreshStats } from '../app.js';
import { readDataFiles, importSnapshot, countsOf, TABLES } from '../data-transfer.js';
import { feedbackCardHtml, bindFeedbackCard } from '../feedback.js';
import { costReportHtml, bindCostReport } from '../cost-report.js';
import { bindTeamCard } from '../team.js';
import { socialRowAll } from '../social.js';

// one icon family for the page: thin outline, same size (the section icons come from the shared set)
const SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  user: SVG('<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>'),
  ticket: SVG('<path d="M4 8a2 2 0 0 0 0 8v2h16v-2a2 2 0 0 1 0-8V6H4z"/><path d="M10 9v6" stroke-dasharray="1.5 2.5"/>'),
};

const TABLE_LABELS = {
  sources: 'مصادر', transcript_lines: 'أسطر نص', vocabulary: 'مفردات', examples: 'أمثلة', occurrences: 'سياقات', user_vocabulary: 'كلماتك',
  review_logs: 'مراجعات', daily_plans: 'خطط يومية', daily_plan_items: 'عناصر الخطط', word_groups: 'مجموعات', word_group_items: 'عضويات', ai_cache: 'ذاكرة الذكاء',
};
const MAIN = ['user_vocabulary', 'sources', 'word_groups', 'review_logs'];
const countsHtml = (c, keys = TABLES) => `<div class="data-counts">${keys.map((t) => `<span>${TABLE_LABELS[t]}: <b class="en-inline">${c[t] ?? 0}</b></span>`).join('')}</div>`;

export async function render(view) {
  const cfg = await api.config();
  state.config = cfg;
  state.user = cfg.user;
  const u = cfg.user;
  const isOwner = !!cfg.can_set_paid || !cfg.auth?.required;
  let theme = 'system';
  try {
    theme = localStorage.getItem('theme') === 'dark' ? 'dark' : 'light';
    // «تلقائي» is gone: an old «auto» becomes what the phone shows now
    if (localStorage.getItem('theme') === 'auto') { theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; localStorage.setItem('theme', theme); }
  } catch {
    /* storage unavailable */
  }

  view.innerHTML = `
    <div class="page-head"><div><div class="eyebrow">Settings</div><h1>الإعدادات</h1></div></div>
    <div class="set-secs">
      <details class="set-sec" open><summary><span class="ss-i">${I.user}</span><b>بياناتي الشخصية</b></summary><div class="ss-body">
        <section class="set-card">
          <div class="set-line"><label class="set-lbl" for="name">الاسم</label><input class="input" id="name" value="${esc(u.name)}"><button class="btn primary sm" id="saveProfile">حفظ</button></div>
        </section>
        ${cfg.auth?.required && u.guest ? `<section class="set-card guest-settings"><b>أنت ضيف</b><a class="btn primary" href="/register" style="justify-self:start">سجّل حسابك المجاني</a><a class="link-btn small" href="/login" style="justify-self:start">عندي حساب</a></section>` : ''}
      ${cfg.auth?.required && !u.guest ? `<section class="set-card acc">
        
        <form id="emForm" class="acc-form"><label for="emIn">الإيميل</label><input class="input en" type="email" id="emIn" autocomplete="email" placeholder="you@gmail.com"><button class="btn sm" type="submit">حفظ</button><div id="emPwWrap" class="hidden" style="grid-column:1 / -1;display:grid;gap:6px"><b class="small">هذا الإيميل عنده حساب. وش تبي تسوي؟</b><label class="row" style="gap:8px;align-items:flex-start;cursor:pointer"><input type="radio" name="emMerge" value="1" checked style="margin-top:4px"><span><b>ادمج كلماتي مع ذاك الحساب</b><br><span class="small ink-2">تنضاف كلماتك لذاك الحساب، وتبقى عندك هنا أيضاً.</span></span></label><label class="row" style="gap:8px;align-items:flex-start;cursor:pointer"><input type="radio" name="emMerge" value="0" style="margin-top:4px"><span><b>انقلني للحساب الآخر فقط</b><br><span class="small ink-2">بدون دمج. كلماتك تبقى في هذا الحساب كما هي.</span></span></label><span class="small ink-2">ثم اكتب كلمة مرور ذاك الحساب واضغط «حفظ» فوق.</span><input class="input en" type="password" id="emPw" autocomplete="current-password" placeholder="كلمة المرور"><button type="button" class="link-btn" id="emForgot" style="justify-self:start">نسيت كلمة المرور؟</button><div id="emResetWrap" class="hidden" style="display:grid;gap:6px"><span class="small ink-2">أرسلنا كود على الإيميل فوق. اكتبه واكتب كلمة المرور الجديدة.</span><input class="input en" id="emCode" inputmode="numeric" maxlength="6" placeholder="الكود"><input class="input en" id="emNewPw" type="password" minlength="4" maxlength="7" placeholder="كلمة المرور الجديدة"><button class="btn sm" id="emResetBtn" type="button" style="justify-self:start">غيّر وادخل</button></div></div></form>
        
        <details class="acc-pw"><summary>تغيير كلمة المرور</summary>
          <form id="pwForm" class="stack" autocomplete="on">
            <input class="hidden" autocomplete="username" value="${esc(u.username || '')}" readonly>
            <input class="input en" type="password" id="pwOld" autocomplete="current-password" placeholder="الحالية" required>
            <input class="input en" type="password" id="pwNew" autocomplete="new-password" placeholder="الجديدة" required>
            <button class="btn sm" type="submit" style="justify-self:start">تغيير</button>
          </form>
        </details><details class="acc-pw" id="mgBox" style="margin-top:6px"><summary>نقل الكلمات من حساب ثاني</summary><form id="mgForm" class="stack" style="margin-top:8px;display:grid;gap:6px"><span class="small ink-2">عندك كلمات في حساب ثاني؟ اكتبي إيميله وكلمة مروره، وتنسخ كلماته لهذا الحساب (الحساب الثاني يبقى كما هو).</span><input class="input en" type="email" id="mgEmail" placeholder="إيميل الحساب الثاني"><input class="input en" type="password" id="mgPw" autocomplete="current-password" placeholder="كلمة مروره"><button class="btn sm" type="submit" style="justify-self:start">انقل الكلمات</button></form></details>
      </section>` : ''}
        <button type="button" class="set-rowbtn" id="joinTeam"><span class="ss-i sm">${I.ticket}</span><span><b>كود الخصم الخاص</b><small>احصل على كودك ورابطك</small></span></button>
      </div></details>

      <details class="set-sec"><summary><span class="ss-i">${icon.palette}</span><b>المظهر والتفضيلات</b></summary><div class="ss-body">
        <h4 class="set-sub">المظهر</h4>
        ${swItem('darkSw', 'الوضع الداكن', '', '', theme === 'dark')}
        <h4 class="set-sub">التشغيل</h4>
        ${swItem('gramSw', 'وضع القواعد', 'يعرض القواعد في الكلمات والتدريب والمقاطع (مطفي للمبتدئ)', '', grammarOn())}
        ${swItem('wideSw', 'المقطع يفتح بشاشة موسّعة', '', '', ls('app.openWide2', '0') === '1')}
        ${swItem('autoSw', 'احفظ كلمات المقطع تلقائيًا', '', '', ls('app.autoSave', '0') === '1')}
        <h4 class="set-sub">المحذوفات</h4>
        <details class="trash-box" id="trashBox"><summary class="set-rowbtn trash-sum"><span class="ss-i sm">${icon.trash}</span><span><b>الكلمات المحذوفة <span class="en-inline" id="trashN"></span></b><small>اللي حذفتيها من كلماتي — تقدر تسترجعها</small></span></summary>
          <div id="trashList" class="trash-list"><p class="small muted">…</p></div></details>
      </div></details>

      <details class="set-sec"><summary><span class="ss-i">${icon.chat}</span><b>التواصل</b></summary><div class="ss-body">
        ${socialRowAll(cfg.contact)}
        ${feedbackCardHtml()}
      </div></details>

      ${isOwner ? `<details class="set-sec"><summary><span class="ss-i">${icon.settings}</span><b>للمالك</b></summary><div class="ss-body">
      <div class="card stack" style="grid-column:1/-1">
        <b>بياناتك</b>
        <div id="counts" class="small muted">…</div>
        <div class="btn-row">
          <a class="btn" href="${api.backupUrl()}" download>${icon.download || '⬇'} تنزيل نسخة احتياطية كاملة (JSON)</a>
          <a class="btn ghost" href="#/words">تصدير الكلمات إلى Excel ←</a>
        </div>
        <button type="button" class="mydata-entry" id="myData"><span class="ic">🧹</span><span><b>إدارة بياناتي</b><span class="tiny muted">مسح الكلمات أو المقاطع أو الإعدادات — مع نسخة احتياطية تلقائية</span></span><span aria-hidden="true">‹</span></button>
        <details class="adv"><summary class="small">⚙ خيارات متقدمة (نقل البيانات، المحرّكات)</summary><div class="stack" style="margin-top:10px">
        <b class="small">نقل بياناتك من النسخة المحلية</b>
        <p class="small ink-2">أغلق نافذة النسخة المحلية أولًا، ثم اختر من مجلدها <span class="en-inline">data</span> الملف <span class="en-inline">lexitube.db</span>
          — ومعه <span class="en-inline">lexitube.db-wal</span> إن وُجد (حدّد الملفين معًا) — أو نسخة احتياطية <span class="en-inline">.json</span>.
          تُقرأ الملفات داخل متصفحك ولا تتغيّر. قبل الاستبدال نحفظ نسخة احتياطية من بياناتك الحالية على الخادم.</p>
        <input type="file" id="dataFile" multiple accept=".db,.sqlite,.json,.db-wal,application/json" class="input">
        <div id="importBox"></div>
        <div id="demoBox"></div>
        <div id="backupsBox"></div>
        <div class="divider" style="margin:6px 0"></div>
        <b class="small">المحرّكات</b>
        <div class="row between small"><span>تحليل المفردات</span><span class="chip ar-chip ${cfg.ai.available ? 'st-mastered' : 'st-learning'}">${cfg.ai.configured ? (cfg.ai.available ? 'OpenRouter ✓' : 'OpenRouter متوقف مؤقتًا') : 'قاموس محلي'}</span></div>
        <p class="tiny muted">${cfg.ai.configured
          ? `القاموس المحلي أولًا، والذكاء الاصطناعي فقط عند الحاجة (والنتائج تُحفظ ولا تُطلب مرتين). النموذج: <span class="en-inline">${esc(cfg.ai.model || '')}</span>`
          : 'شرح الذكاء الاصطناعي غير متاح — نستخدم القاموس المحلي.'}</p>
        <div class="row between small"><span>تحويل النص إلى كلام</span><span class="chip ar-chip ${cfg.tts.server ? 'st-mastered' : 'st-learning'}">${cfg.tts.server ? esc(cfg.tts.provider) : 'أصوات المتصفح'}</span></div>
        <div class="row between small"><span>نسخة التطبيق</span><span class="chip en-inline">v${esc(cfg.app?.version || '?')}</span></div>
        <div class="row between small"><span>قاعدة البيانات</span><span class="chip en-inline">${cfg.database.engine === 'postgres' ? 'Postgres' : 'SQLite (محلي)'}</span></div>
        </div></details>
      </div>
${cfg.can_set_paid ? '<a class="set-rowbtn" href="/admin.html"><span class="ss-i sm">'+icon.sliders+'</span><span><b>لوحة التحكم</b></span></a>' : ''}
      ${cfg.can_set_paid ? `<div class="card stack" style="grid-column:1/-1" id="paidCard">
        <b>🔒 ميزات مدفوعة — لك أنت فقط</b>
        <p class="tiny muted" style="margin:0">تستهلك رصيد الذكاء الاصطناعي، فهي <b>مطفية</b> عندك وغير موجودة أصلًا عند غيرك. شغّليها للضرورة وأطفيها بعدها. (البديل المجاني: زر ChatGPT.)</p>
        <div class="row between small"><span>📝 ملخص المقطع كامل</span><label class="tg-switch"><input type="checkbox" data-paid="summary" ${cfg.paid?.summary ? 'checked' : ''}><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div>
        <div class="row between small"><span>السوالف باختصار (كل فترة داخل الفيديو)</span><label class="tg-switch"><input type="checkbox" data-paid="recap" ${cfg.paid?.recap ? 'checked' : ''}><span class="tg-track" aria-hidden="true"><span class="tg-knob"></span></span></label></div>
      </div>` : ''}
      ${!cfg.auth?.required || u.role === 'admin' ? costReportHtml() : ''}
      ${cfg.features?.demo_reset ? `<div class="card stack">
        <b>البيانات التجريبية (محلي فقط)</b>
        <p class="small ink-2">إعادة تعيين البيانات التجريبية تحذف كل شيء (بما فيه كلماتك) وتعيد إنشاء الفيديوهات والكلمات التجريبية.</p>
        <button class="btn bad" id="reset" style="justify-self:start">${icon.trash} إعادة تعيين البيانات التجريبية</button>
      </div>` : ''}
      </div></details>` : ''}

      <details class="set-sec"><summary><span class="ss-i">${icon.star}</span><b>اشتراكي</b></summary><div class="ss-body">
        <button type="button" class="set-rowbtn" id="subLink"><span class="ss-i sm">${icon.star}</span><span><b>الخطة والتجربة والإلغاء</b><small>دقايق اليوم وحالة اشتراكك</small></span></button>
      </div></details>
      <details class="set-sec"><summary><span class="ss-i">${icon.doc}</span><b>السياسة والخصوصية والشروط</b></summary><div class="ss-body">
        <button type="button" class="set-rowbtn" id="legalLink"><span class="ss-i sm">${icon.doc}</span><span><b>اقرأ السياسة والشروط</b><small>الخصوصية وشروط الاستخدام</small></span></button>
      </div></details>
      ${cfg.auth?.required && !u.guest ? `<details class="set-sec"><summary><span class="ss-i">${icon.trash}</span><b>حذف الحساب</b></summary><div class="ss-body stack">
        <p class="tiny muted" style="margin:0">يُحذف الحساب وكل كلماته ومقاطعه نهائياً، ولا يرجع. اكتب كلمة المرور واكتب «حذف» للتأكيد.</p>
        <input class="input en" id="delPass" type="password" placeholder="كلمة المرور" autocomplete="current-password">
        <input class="input" id="delConfirm" placeholder="اكتب: حذف">
        <button type="button" class="btn bad" id="delAccount" style="justify-self:start">احذف حسابي نهائياً</button>
      </div></details>` : ''}
      ${cfg.auth?.required && !u.guest ? '<button type="button" class="btn set-logout" id="logout">تسجيل الخروج</button>' : ''}
    </div>`;

  const $ = (s) => view.querySelector(s);
  $('#saveProfile').addEventListener('click', async () => {
    state.user = await api.updateMe({ name: $('#name').value });
    toast('تم الحفظ');
  });
  // 🔘 every switch: green = on (its options open), grey = off (they fold away)
  const bindSw = (id, onChange) => $(`#${id}`)?.addEventListener('change', (e) => {
    e.target.closest('.set-item')?.classList.toggle('on', e.target.checked);
    onChange(e.target.checked);
  });
  bindSw('darkSw', (on) => { const t = on ? 'dark' : 'light'; try { localStorage.setItem('theme', t); } catch { /* ignore */ } applyTheme(t); });
  bindSw('gramSw', (on) => { lsSet('app.grammar', on ? '1' : '0'); applyGrammarMode(); toast(on ? '📚 وضع القواعد شغّال' : 'وضع القواعد مطفي — اختفت القواعد من الموقع'); });
  bindSw('wideSw', (on) => lsSet('app.openWide2', on ? '1' : '0'));
  bindSw('autoSw', (on) => lsSet('app.autoSave', on ? '1' : '0'));
  $('#reset')?.addEventListener('click', async () => {
    if (!confirm('سيتم حذف كل البيانات وإعادة إنشاء البيانات التجريبية. متابعة؟')) return;
    await api.resetDemo();
    toast('تمت إعادة التعيين');
    refreshStats();
    location.hash = '#/';
  });

  $('#unForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { const r = await api.changeUsername($('#unIn').value.trim()); $('#unIn').value = r.username; toast('تم حفظ اسم المستخدم ✓'); } catch (err) { toast(err.message); }
  });
  view.querySelectorAll('[data-soon]').forEach((b) => b.addEventListener('click', () => toast(`حساب ${b.dataset.soon} — قريبًا 🔜`)));
  if ($('#emForm')) {
    api.myEmail().then((r) => { if (r.email) $('#emIn').value = r.email; }).catch(() => {});
    $('#emForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const pw = $('#emPw').value;
        const merge = (document.querySelector('input[name=emMerge]:checked')?.value ?? '1') === '1';
        const r = await api.saveEmail($('#emIn').value.trim(), pw || undefined, merge);
        if (r.switched) { toast(r.merged ? 'دخلت على الحساب ودمجنا كلماتك فيه ✓' : 'دخلت على الحساب الآخر ✓'); setTimeout(() => location.reload(), 800); return; }
        $('#emPwWrap').classList.add('hidden'); $('#emPw').value = '';
        toast('تم حفظ الإيميل ✓');
      } catch (err) {
        if (err.data?.code === 'need_password') { // ask for the other account's password (or the forgot-password way)
          $('#emPwWrap').classList.remove('hidden'); $('#emPw').classList.remove('hidden'); $('#emResetWrap').classList.add('hidden');
        }
        toast(err.message);
      }
    });
  }
  $('#mgForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.mergeAccount($('#mgEmail').value.trim(), $('#mgPw').value);
      $('#mgPw').value = '';
      toast('انتقلت كلماتك للحساب ✓');
    } catch (err) { toast(err.message); }
  });
  if ($('#emForgot')) {
    // «نسيت»: a code goes to the email written above; then the new password
    $('#emForgot').addEventListener('click', async () => {
      const email = $('#emIn').value.trim();
      if (!email) return toast('اكتب الإيميل فوق أول');
      try { await api.forgotPassword(email); $('#emPw').classList.add('hidden'); $('#emResetWrap').classList.remove('hidden'); toast('أرسلنا الكود على الإيميل ✓'); } catch (err) { toast(err.message); }
    });
    $('#emResetBtn').addEventListener('click', async () => {
      try {
        await api.resetPassword({ login: $('#emIn').value.trim(), code: $('#emCode').value.trim(), password: $('#emNewPw').value });
        toast('تم تغيير كلمة المرور ✓');
        setTimeout(() => location.reload(), 700);
      } catch (err) { toast(err.message); }
    });
  }
  if ($('#phForm')) {
    api.myPhone().then((r) => { if (r.phone) $('#phIn').value = /^9665\d{8}$/.test(r.phone) ? `0${r.phone.slice(3)}` : r.phone; }).catch(() => {});
    $('#phForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api.savePhone($('#phIn').value.trim()); toast('تم حفظ رقم الجوال ✓'); } catch (err) { toast(err.message); }
    });
  }
  $('#pwForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.changePassword($('#pwOld').value, $('#pwNew').value);
      $('#pwOld').value = '';
      $('#pwNew').value = '';
      toast('تم تغيير كلمة المرور');
    } catch (err) {
      toast(err.message);
    }
  });
  // 🗑 المحذوفات: the words deleted from «كلماتي» wait here (loaded when the box is opened) — restore one, restore all, or remove for good
  const trashBox = $('#trashBox');
  const drawTrash = async () => {
    const list = $('#trashList');
    try {
      const { items } = await api.wordsTrash();
      $('#trashN').textContent = items.length ? `(${items.length})` : '';
      list.innerHTML = items.length
        ? `<div class="btn-row"><button type="button" class="btn sm" id="trAll">↩ استرجاع الكل</button><button type="button" class="btn sm ghost" id="trPurge" style="color:var(--bad)">حذف نهائي للكل</button></div>
          <div class="trash-rows">${items.slice(0, 300).map((w) => `<div class="trash-row"><span><b class="en">${esc(w.term)}</b> <small class="muted">${esc(w.arabic || '')}</small></span><button type="button" class="btn sm" data-restore="${w.uv_id}">↩ استرجاع</button></div>`).join('')}${items.length > 300 ? `<p class="tiny muted">و${items.length - 300} كلمة أخرى — «استرجاع الكل» يشملها.</p>` : ''}</div>`
        : '<p class="small muted">ما فيه كلمات محذوفة.</p>';
      list._ids = items.map((w) => w.uv_id);
    } catch (err) { list.innerHTML = `<p class="small muted">${esc(err.message)}</p>`; }
  };
  trashBox?.addEventListener('toggle', () => { if (trashBox.open) drawTrash(); });
  api.wordsTrash().then((r) => { if (r.items.length) $('#trashN').textContent = `(${r.items.length})`; }).catch(() => {}); // the count only
  $('#trashList')?.addEventListener('click', async (e) => {
    const list = $('#trashList');
    try {
      const one = e.target.closest('[data-restore]');
      if (one) { await api.restoreWords([Number(one.dataset.restore)]); toast('رجعت الكلمة لكلماتي ✓'); refreshStats(); return drawTrash(); }
      if (e.target.closest('#trAll')) { const r = await api.restoreWords(list._ids || []); toast(`رجعت ${r.restored} كلمة لكلماتي ✓`); refreshStats(); return drawTrash(); }
      if (e.target.closest('#trPurge')) {
        if (!confirm('حذف نهائي لكل الكلمات المحذوفة؟ ما تقدر تسترجعها بعدها.')) return undefined;
        const r = await api.purgeWords(list._ids || []); toast(`حُذفت ${r.purged} كلمة نهائيًا`); return drawTrash();
      }
    } catch (err) { toast(err.message); }
    return undefined;
  });
  $('#legalLink')?.addEventListener('click', () => { location.hash = '#/legal'; });
  $('#delAccount')?.addEventListener('click', async () => {
    if (!confirm('متأكد تحذف الحساب وكل بياناته نهائياً؟')) return;
    try {
      await api.deleteAccount($('#delPass').value, $('#delConfirm').value.trim());
      location.href = '/';
    } catch (err) { toast(err.message); }
  });
  $('#subLink')?.addEventListener('click', () => { location.hash = '#/subscription'; });
  $('#logout')?.addEventListener('click', async () => {
    await api.logout().catch(() => {});
    location.replace('/login');
  });

  bindFeedbackCard(view);
  bindTeamCard(view);
  bindCostReport(view);
  view.querySelectorAll('[data-paid]').forEach((box) => box.addEventListener('change', async () => {
    try {
      const r = await api.setPaid({ [box.dataset.paid]: box.checked });
      state.config = { ...(state.config || cfg), paid: r.paid };
      toast(box.checked ? 'شغّلتها — تستهلك رصيد الذكاء الاصطناعي، لا تنسى تطفينها' : 'انطفت ✓');
    } catch (err) { box.checked = !box.checked; toast(err.message); }
  }));

  if (isOwner) {
  /* ---------------------------------------------------------- data */
  let current = {};
  const loadSummary = async () => {
    try {
      const s = await api.dataSummary();
      current = s.counts;
      $('#counts').innerHTML = countsHtml(current, MAIN);
      const empty = !current.sources && !current.user_vocabulary;
      $('#demoBox').innerHTML = empty
        ? `<div class="alert info"><span>حسابك فارغ. انقل بياناتك من النسخة المحلية بالأعلى، أو جرّب التطبيق بالبيانات التجريبية.</span>
            <div><button class="btn sm" id="demo">تحميل البيانات التجريبية</button></div></div>`
        : '';
      $('#demo')?.addEventListener('click', async (ev) => {
        ev.target.disabled = true;
        try {
          await api.loadDemo();
          toast('تمت إضافة البيانات التجريبية');
          refreshStats();
          loadSummary();
        } catch (err) {
          toast(err.message);
          ev.target.disabled = false;
        }
      });
      $('#backupsBox').innerHTML = s.backups.length
        ? `<details class="small"><summary>نسخ احتياطية محفوظة على الخادم (${s.backups.length})</summary>
            <ul style="margin:6px 0 0">${s.backups.map((b) => `<li><a href="${api.serverBackupUrl(b.id)}" download>${esc(b.created_at.slice(0, 16).replace('T', ' '))}</a> · ${REASONS[b.reason] || 'يدوية'} · <button type="button" class="linkish" data-restore="${b.id}">استرجاع</button></li>`).join('')}</ul></details>`
        : '';
    } catch (err) {
      $('#counts').textContent = err.message;
    }
  };
  loadSummary();

  /* ---------------------------------------------------------- 🧹 إدارة بياناتي */
  $('#myData').addEventListener('click', () => openMyData({ onDone: () => { refreshStats(); loadSummary(); } }));
  view.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-restore]');
    if (!b) return;
    if (!confirm('نرجّع بياناتك كما كانت في هذه النسخة؟ (نحفظ نسخة من الحالية أولًا)')) return;
    b.disabled = true;
    b.innerHTML = '<span class="spinner"></span>';
    try {
      const snap = await api.serverBackup(b.dataset.restore);
      await importSnapshot(snap);
      toast('تم الاسترجاع ✓');
      refreshStats();
      loadSummary();
    } catch (err) {
      toast(err.message);
      b.disabled = false;
      b.textContent = 'استرجاع';
    }
  });

  $('#dataFile').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    const file = files.find((f) => !/-(wal|shm)$/i.test(f.name)) || files[0];
    const box = $('#importBox');
    if (!file) return;
    box.innerHTML = '<p class="small"><span class="spinner"></span> نقرأ الملف…</p>';
    let snap;
    try {
      snap = await readDataFiles(files);
    } catch (err) {
      box.innerHTML = `<div class="alert"><b>${esc(err.message)}</b></div>`;
      return;
    }
    const incoming = countsOf(snap);
    const hasCurrent = Object.values(current).some((n) => n > 0);
    box.innerHTML = `<div class="card soft stack">
        <b class="small">في الملف <span class="en-inline">${esc(file.name)}</span>:</b>${countsHtml(incoming)}
        ${hasCurrent ? `<div class="alert warn"><span>سيحلّ محتوى الملف <b>محل</b> بياناتك الحالية على الموقع (${current.user_vocabulary || 0} كلمة). سنحفظ نسخة احتياطية منها أولًا على الخادم، ويمكنك أيضًا تنزيلها الحين.</span></div>` : ''}
        <div class="btn-row">${hasCurrent ? `<a class="btn sm" href="${api.backupUrl()}" download>تنزيل بياناتي الحالية أولًا</a>` : ''}
          <button class="btn primary" id="doImport">${hasCurrent ? 'استبدال ونقل البيانات' : 'نقل البيانات'}</button></div>
        <div class="progress-line hidden" id="impProg"><i></i></div><div id="impMsg" class="small"></div>
      </div>`;
    $('#doImport').addEventListener('click', async (ev) => {
      if (hasCurrent && !confirm('سيتم استبدال بياناتك الحالية بمحتوى الملف (بعد حفظ نسخة احتياطية). متابعة؟')) return;
      ev.target.disabled = true;
      const bar = $('#impProg');
      bar.classList.remove('hidden');
      $('#impMsg').innerHTML = '<span class="spinner"></span> ننقل البيانات… لا تغلق الصفحة.';
      try {
        const r = await importSnapshot(snap, (done, total) => {
          bar.firstElementChild.style.width = `${Math.round((100 * done) / Math.max(1, total))}%`;
        });
        bar.firstElementChild.style.width = '100%';
        $('#impMsg').innerHTML = r.ok
          ? `<div class="alert info"><b>✓ تم النقل والتحقق: كل الجداول مطابقة للملف.</b></div>`
          : `<div class="alert warn"><b>تم النقل مع اختلاف في بعض الأعداد:</b><ul>${TABLES.filter((t) => r.actual[t] !== r.expected[t]).map((t) => `<li>${TABLE_LABELS[t]}: الملف ${r.expected[t]} · الموقع ${r.actual[t]}</li>`).join('')}</ul>
              <span class="small">نسختك السابقة محفوظة على الخادم ويمكن استرجاعها من القائمة أدناه.</span></div>`;
        toast('تم نقل البيانات');
        refreshStats();
        loadSummary();
      } catch (err) {
        $('#impMsg').innerHTML = `<div class="alert"><b>${esc(err.message)}</b><span class="small">بياناتك السابقة محفوظة كنسخة احتياطية على الخادم — يمكنك تنزيلها من القائمة أدناه واستيرادها مجددًا.</span></div>`;
        loadSummary();
      }
    });
  });
  }
}

const REASONS = {
  'before-import': 'قبل الاستيراد', 'before-wipe-words': 'قبل مسح الكلمات', 'before-wipe-videos': 'قبل مسح المقاطع', 'before-wipe-all': 'قبل البداية الجديدة',
};

// Site settings kept in this browser (not learning data, not caches).
const SETTING_KEY = /^(theme$|reader\.|practice\.|listen\.|help\.|words\.|filters?\.|fields\.(level|last)$)/;
const SETTINGS_BACKUP = 'settings.backup';
const DEFAULT_PREFS = { daily_goal: 10, speech_rate: 1, speak_arabic: false };

async function resetSettings() {
  const saved = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (SETTING_KEY.test(k)) saved[k] = localStorage.getItem(k);
    }
    const u = state.user || {};
    localStorage.setItem(SETTINGS_BACKUP, JSON.stringify({ at: new Date().toISOString(), local: saved, prefs: { daily_goal: u.daily_goal, speech_rate: u.speech_rate, speak_arabic: u.speak_arabic } }));
    Object.keys(saved).forEach((k) => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
  document.documentElement.removeAttribute('data-theme');
  state.user = await api.updateMe(DEFAULT_PREFS);
}

async function restoreSettings() {
  let b = null;
  try { b = JSON.parse(localStorage.getItem(SETTINGS_BACKUP) || 'null'); } catch { /* ignore */ }
  if (!b) throw new Error('ما فيه نسخة محفوظة من إعداداتك.');
  for (const [k, v] of Object.entries(b.local || {})) localStorage.setItem(k, v);
  if (b.prefs?.daily_goal) state.user = await api.updateMe(b.prefs);
  if (b.local?.theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
}

const MY_DATA = [
  { k: 'words', ic: '📚', t: 'مسح الكلمات', d: 'كلماتك المحفوظة وتقدّمك ومراجعاتك ومجموعاتك. المقاطع تبقى.' },
  { k: 'videos', ic: '🎬', t: 'مسح المقاطع', d: 'المقاطع اللي أضفتها. كلماتك تبقى.' },
  { k: 'settings', ic: '⚙️', t: 'استعادة الإعدادات الأصلية', d: 'إعدادات الموقع (المظهر، القارئ، الفلاتر، الهدف اليومي، الصوت) ترجع للأصل. بياناتك تبقى.' },
  { k: 'all', ic: '✨', t: 'بداية جديدة', d: 'كل اللي فوق: الكلمات والمقاطع والإعدادات. حسابك يبقى.' },
];

function openMyData({ onDone }) {
  let hasSettingsBackup = false;
  try { hasSettingsBackup = Boolean(localStorage.getItem(SETTINGS_BACKUP)); } catch { /* ignore */ }
  const box = openModal(`<div class="stack">
    <h2 style="margin:0;padding-inline-start:40px">🧹 إدارة بياناتي</h2>
    <p class="tiny muted" style="margin:0">قبل أي مسح نحفظ نسخة احتياطية تقدر ترجّعها من «بياناتك ← خيارات متقدمة».</p>
    <div class="mydata-list">${MY_DATA.map((o) => `<button type="button" class="mydata-opt${o.k === 'all' ? ' danger' : ''}" data-md="${o.k}"><span class="md-ic">${o.ic}</span><span><b>${o.t}</b><span class="tiny muted">${o.d}</span></span></button>`).join('')}</div>
    ${hasSettingsBackup ? '<button type="button" class="btn sm ghost" id="mdRestoreSettings" style="justify-self:start">↩ رجّع إعداداتي السابقة</button>' : ''}
    <div id="mdConfirm"></div>
  </div>`);
  const q = (s) => box.querySelector(s);
  box.querySelector('#mdRestoreSettings')?.addEventListener('click', async () => {
    try { await restoreSettings(); toast('رجعت إعداداتك ✓'); closeModal(); onDone(); } catch (err) { toast(err.message); }
  });
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-md]');
    if (!b) return;
    const o = MY_DATA.find((x) => x.k === b.dataset.md);
    box.querySelectorAll('[data-md]').forEach((x) => x.classList.toggle('on', x === b));
    q('#mdConfirm').innerHTML = `<div class="card soft stack">
      <b class="small">${o.ic} ${o.t}</b>
      <label class="field small">للمتابعة اكتب <b>تأكيد</b><input class="input" id="mdWord" autocomplete="off" placeholder="تأكيد"></label>
      <button type="button" class="btn bad" id="mdGo" disabled>${o.t}</button></div>`;
    const word = q('#mdWord');
    const go = q('#mdGo');
    word.focus();
    word.addEventListener('input', () => { go.disabled = word.value.trim() !== 'تأكيد'; });
    go.addEventListener('click', async () => {
      go.disabled = true;
      go.innerHTML = '<span class="spinner"></span> لحظة…';
      try {
        if (o.k === 'words' || o.k === 'videos') await api.wipeData(o.k);
        if (o.k === 'all') await api.wipeData('all');
        if (o.k === 'settings' || o.k === 'all') await resetSettings();
        toast(`تم: ${o.t} ✓ — النسخة الاحتياطية محفوظة`);
        closeModal();
        onDone();
        if (o.k === 'settings' || o.k === 'all') setTimeout(() => location.reload(), 600);
      } catch (err) {
        toast(err.message);
        go.disabled = false;
        go.textContent = o.t;
      }
    });
  });
}


const ls = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
/** One setting: the switch right next to its name (green = on); its own options open under it only when on. */
function swItem(id, title, note, sub = '', on = null) {
  const checked = on === null ? ls('goal.off', '0') !== '1' : !!on;
  return `<div class="set-item${checked ? ' on' : ''}">
    <label class="set-top"><input type="checkbox" class="sw" id="${id}" ${checked ? 'checked' : ''}><span class="set-t"><b>${title}</b>${note ? `<small>${note}</small>` : ''}</span></label>
    ${sub ? `<div class="set-sub"><div class="set-sub-in">${sub}</div></div>` : ''}
  </div>`;
}
