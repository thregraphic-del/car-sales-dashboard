// ⭐ «اشتراكي»: today's minutes, the two plans (monthly / yearly) paid through TuwaiqPay, a discount code, and cancelling.
// Paying opens TuwaiqPay's page; coming back, the page waits for the payment notice (the server's proof) and then shows the new state.
import { api } from '../core/api.js';
import { esc, icon, toast, openModal, closeModal } from '../core/ui.js';

const mins = (s) => Math.floor((Number(s) || 0) / 60);
const dateTxt = (iso) => (iso ? new Date(iso).toLocaleDateString('ar-SA', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

const FEATURES = ['شوف الكلمات باللغتين.', 'احفظ الكلمات اللي تهمك.', 'تدرب عليها بالألعاب.', 'افهم المقاطع واستخرج ملخصاتها ومقتطفاتها.', 'تابع تقدمك في تعلم اللغة.'];
const QUOTE = 'شوف، افهم، واستفد… ومع التعرّض المستمر تتعلّم مثل ما تعلّمت لغتك الأم.';
const featuresList = () => `<ul>${FEATURES.map((f) => `<li>${f}</li>`).join('')}</ul><p class="sub-quote">${QUOTE}</p>`;

/**
 * The window that asks for the mobile number (and a discount code, if there is one); «تم» opens TuwaiqPay's page.
 * `next` is where to go once the payment is done (the clip the learner was opening); `onFree` runs when a code gave free days instead.
 */
function payWindow(d, planId, { next = '', onFree } = {}) {
  const plan = d.plans.find((x) => x.id === planId);
  const m = openModal(`<div class="stack" id="payWin" style="gap:12px"><h3 style="margin:0">أكمل اشتراكك</h3>
    <p class="small muted" style="margin:0">الاشتراك ${esc(plan?.period || '')}${plan ? ` · ${esc(plan.pay_price ?? plan.price)} ريال` : ''}</p>
    <label class="field" style="margin:0"><span class="tiny muted">رقم جوالك (تطلبه صفحة الدفع)</span><input class="input en" id="mPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0501234567" value="${esc(d.phone || '')}"></label>
    <label class="field" style="margin:0"><span class="tiny muted">كود خصم (اختياري)</span><input class="input en" id="mCode" autocomplete="off" autocapitalize="characters" placeholder="${d.promo ? esc(d.promo.code) : ''}"></label>
    <button class="btn primary" id="mGo" type="button">تم</button></div>`);
  m.querySelector('#mPhone').focus();
  m.querySelector('#mGo').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const phone = m.querySelector('#mPhone').value.trim();
    const code = m.querySelector('#mCode').value.trim();
    if (!phone) { toast('اكتب رقم جوالك'); m.querySelector('#mPhone').focus(); return; }
    btn.disabled = true;
    try {
      if (code) {
        const r = await api.redeemCode(code);
        if (r.kind === 'days') { closeModal(); toast('تم تفعيل الأيام المجانية ✓'); onFree?.(); return; } // free days: no payment needed
        if (r.promo?.percent) toast(`تم تطبيق خصم ${r.promo.percent}٪ 🏷️`);
      }
      const r = await api.checkout(planId, phone);
      localStorage.setItem('pay.pending', JSON.stringify({ t: Date.now(), until: d.status.until || null, next })); // on coming back, wait for the payment notice, then open `next`
      location.href = r.link;
    } catch (err) { toast(err.message); btn.disabled = false; }
  });
}

/** The standalone page (where the payment page sends the customer back to). */
export async function render(view) {
  view.innerHTML = `<div class="page-head compact"><div><h1>اشتراكي</h1></div><a class="btn sm ghost" href="#/settings">${icon.prev} رجوع</a></div>
    <div class="stack" id="subBox"><p class="muted small">جاري التحميل…</p></div>`;
  return mount(view.querySelector('#subBox'));
}

/** The floating window «اختر باقتك»: the two plans side by side + what they give; a plan leads to the mobile number + code, then payment. `back` = where to go after paying. */
function plansWindow(d, back) {
  const monthly = d?.plans?.find((x) => x.id === 'monthly');
  const yearly = d?.plans?.find((x) => x.id === 'yearly');
  if (d?.guest) { toast('سجّل حساب مجاني أولًا'); location.href = '/register'; return; }
  const save = monthly && yearly && monthly.price > 0 ? Math.round(100 * (1 - yearly.price / (12 * monthly.price))) : 0;
  const box = (p) => `<button type="button" class="lim-pl${p.id === 'yearly' ? ' best' : ''}" data-plan="${esc(p.id)}">${p.id === 'yearly' && save > 0 ? `<span class="sub-ribbon">خصم ${save}٪</span>` : ''}
    <span class="sub-plan-name">${esc(p.period || p.name)}</span><span class="sub-plan-price"><b class="num">${esc(p.pay_price ?? p.price)}</b> <small>ريال</small></span></button>`;
  const m = openModal(`<div class="stack" style="gap:12px"><h3 style="margin:0;text-align:center">اختر باقتك</h3>
    <div class="lim-pls">${(d?.plans || []).map(box).join('')}</div>
    <details class="sub-feat"><summary>وش بتستفيد؟</summary>${featuresList()}</details></div>`);
  m.querySelectorAll('[data-plan]').forEach((b) => b.addEventListener('click', () => {
    closeModal();
    const after = () => api.subscription().then((n) => party(n.status, back)).catch(() => { if (back) location.hash = back; });
    payWindow(d, b.dataset.plan, { next: back, onFree: after });
  }));
}

const continueTxt = (d) => { const m = d?.plans?.find((x) => x.id === 'monthly'); return `كمّل الحين بـ${esc(m?.pay_price ?? m?.price ?? 6)} ريال للشهر`; };

/**
 * 🚧 The day's minutes are over. Simple: «خلصت ١٠ دقايق» and two buttons — «كمّل بكرة» (white) and «كمّل الحين بـ٦ ريال للشهر» (tiffany).
 * The tiffany one opens the plans window; after paying, the congratulation card opens the clip again.
 */
export async function limitScreen(view) {
  const back = location.hash; // the clip she was opening
  let d = null; try { d = await api.subscription(); } catch { /* generic texts below */ }
  const sub = d?.status?.active;
  view.innerHTML = `<div class="card stack lim-card"><div class="big" aria-hidden="true">⏱</div>
    <b class="lim-t">${sub ? 'خلصت دقائق اليوم' : `خلصت ${mins(d?.watch?.limit_sec ?? 600)} دقايق`}</b>
    <div class="lim-btns"><a class="btn lim-white" href="#/add">كمّل بكرة</a>
      ${sub ? '' : `<button class="btn lim-tiff" id="limGo" type="button">${continueTxt(d)}</button>`}</div></div>`;
  view.querySelector('#limGo')?.addEventListener('click', () => plansWindow(d, back));
}

/** A card over the page with the same two choices as the day's-limit screen («كمّل بكرة» / «كمّل الحين بـ٦ ريال للشهر»); used when the 10 free trained words are over. */
export async function limitOverlay(title) {
  if (document.querySelector('.pay-check')) return;
  const el = document.createElement('div');
  el.className = 'pay-check';
  el.setAttribute('role', 'alertdialog');
  document.body.appendChild(el);
  let d = null; try { d = await api.subscription(); } catch { /* generic */ }
  el.innerHTML = `<div class="pc-card"><div class="big" aria-hidden="true">⏱</div><b class="lim-t">${esc(title)}</b>
    <div class="lim-btns"><button class="btn lim-white" id="loLater" type="button">كمّل بكرة</button>${d?.status?.active ? '' : `<button class="btn lim-tiff" id="loNow" type="button">${continueTxt(d)}</button>`}</div></div>`;
  el.querySelector('#loLater').addEventListener('click', () => { el.remove(); location.hash = '#/add'; });
  el.querySelector('#loNow')?.addEventListener('click', () => { const back = location.hash; el.remove(); plansWindow(d, back); });
}

/**
 * 💳 Back from the payment page (on any page of the site): never let the learner in on a guess. A full card says «نتأكد من دفعتك…» and asks the server
 * (the payment notice is the only proof) every 2 seconds. Paid → the congratulation card, then the clip. Not paid after a short wait (closed or cancelled the
 * payment) → the same two choices as the day's-limit screen, and a «دفعت؟ تحقق مرة ثانية» link in case the notice is only late.
 */
export async function checkReturn() {
  let mark = null; try { mark = JSON.parse(localStorage.getItem('pay.pending') || 'null'); } catch { /* none */ }
  if (!mark || (mark.checking && Date.now() - mark.checking < 60000)) return; // another check is running (a stale one, from a closed tab, is taken over)
  if (Date.now() - mark.t > 30 * 60000) { localStorage.removeItem('pay.pending'); return; }
  mark.checking = Date.now(); localStorage.setItem('pay.pending', JSON.stringify(mark)); // the «اشتراكي» page leaves a mark that is being checked here alone
  document.querySelector('.pay-check')?.remove();
  const el = document.createElement('div');
  el.className = 'pay-check';
  el.setAttribute('role', 'status');
  document.body.appendChild(el);
  const paidNow = (d) => d.status.active && (d.status.until || null) !== (mark.until || null);
  const done = () => { localStorage.removeItem('pay.pending'); el.remove(); };
  const waiting = () => { el.innerHTML = '<div class="pc-card"><span class="spinner"></span><b>نتأكد من دفعتك…</b><span class="tiny muted">لحظات</span></div>'; };
  const notPaid = (d) => {
    localStorage.removeItem('pay.pending');
    el.innerHTML = `<div class="pc-card"><div class="big" aria-hidden="true">⏳</div><b class="lim-t">ما وصلنا تأكيد دفعتك</b>
      <div class="lim-btns"><button class="btn lim-white" id="pcLater" type="button">كمّل بكرة</button><button class="btn lim-tiff" id="pcNow" type="button">${continueTxt(d)}</button></div>
      <button class="link-btn tiny" id="pcAgain" type="button">دفعت؟ تحقق مرة ثانية</button></div>`;
    el.querySelector('#pcLater').addEventListener('click', () => { el.remove(); location.hash = '#/add'; });
    el.querySelector('#pcNow').addEventListener('click', () => { el.remove(); plansWindow(d, mark.next || ''); });
    el.querySelector('#pcAgain').addEventListener('click', () => { localStorage.setItem('pay.pending', JSON.stringify({ ...mark, checking: Date.now() })); run(12000); });
  };
  const run = async (ms) => {
    waiting();
    const until = Date.now() + ms;
    let d = null;
    for (;;) {
      try { d = await api.subscription(); } catch { /* try again */ }
      if (d && paidNow(d)) { done(); party(d.status, mark.next || ''); return; }
      if (Date.now() >= until) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    notPaid(d);
  };
  await run(12000);
}

/** The whole subscription block, drawn into `box` (the «اشتراكي» section of the settings page opens it in place; the page above uses it too). */
export async function mount(box) {
  let pollUntil = null;
  let nextAfter = ''; // the clip to open after the congratulation card
  let celebrate = false; // set when coming back from a payment that has just been switched on: a happy card instead of a small toast
  const draw = async () => {
    const d = await api.subscription();
    // coming back from the payment page: the subscription is switched on by TuwaiqPay's notice, which can take a few seconds
    const mark = (() => { try { return JSON.parse(localStorage.getItem('pay.pending') || 'null'); } catch { return null; } })();
    if (mark?.checking && Date.now() - mark.checking < 60000) { /* checkReturn() is on it */ } else if (mark && (Date.now() - mark.t > 30 * 60000 || (d.status.until || null) !== (mark.until || null))) {
      localStorage.removeItem('pay.pending');
      if ((d.status.until || null) !== (mark.until || null) && Date.now() - mark.t <= 30 * 60000) { celebrate = true; nextAfter = mark.next || ''; }
    } else if (mark) {
      d.pending = true;
      if (!mark.until_t) { mark.until_t = Date.now() + 2 * 60000; localStorage.setItem('pay.pending', JSON.stringify(mark)); } // the 2 minutes of waiting count from the first time back here, not from every reload
      pollUntil ??= mark.until_t;
      if (Date.now() < pollUntil) setTimeout(() => { if (box.isConnected) draw().catch(() => {}); }, 4000);
      else d.late = true; // two minutes and no notice yet: say so instead of waiting forever
    }
    const w = d.watch; const pct = Math.min(100, Math.round((100 * (w.used_sec || 0)) / (w.limit_sec || 1)));
    if (celebrate && d.status.active) { celebrate = false; party(d.status, nextAfter); nextAfter = ''; }
    const monthly = d.plans.find((p) => p.id === 'monthly'); const yearly = d.plans.find((p) => p.id === 'yearly');
    const save = monthly && yearly && monthly.price > 0 ? Math.round(100 * (1 - yearly.price / (12 * monthly.price))) : 0; // what the yearly plan saves against twelve months
    const planCard = (p, i) => {
      const cut = p.pay_price != null && p.pay_price < p.price;
      return `<label class="sub-plan${p.id === 'yearly' ? ' best' : ''}"><input type="radio" name="plan" value="${esc(p.id)}" ${p.id === 'yearly' ? 'checked' : ''}>
        ${p.id === 'yearly' && save > 0 ? `<span class="sub-ribbon">عرض قوي · خصم ${save}٪</span>` : ''}
        <span class="sub-plan-name">${esc(p.period || p.name)}</span>
        <span class="sub-plan-price">${cut ? `<s class="muted">${esc(p.price)}</s> ` : ''}<b class="num">${esc(cut ? p.pay_price : p.price)}</b> <small>ريال</small></span></label>`;
    };
    const features = `<details class="sub-feat"><summary>مميزات الاشتراك</summary>${featuresList()}</details>`;
    const buy = d.status.active ? '' : `<div class="stack" id="planCard" style="gap:10px">
        ${d.pending && !d.late ? '<p class="small" style="margin:0">⏳ نتأكد من دفعتك… لحظات.</p>' : ''}
        ${d.late ? '<p class="small" style="margin:0">ما وصلنا تأكيد الدفع بعد. جرّب <a href="#/subscription" onclick="location.reload();return false">تحديث الصفحة</a>، وإذا انسحب المبلغ ولم يتفعّل اشتراكك راسلنا واتساب 0537248302.</p>' : ''}
        <div class="sub-plans">${d.plans.map(planCard).join('')}</div>
        ${d.promo ? `<p class="small" style="margin:0">🏷️ ${d.promo.via === 'ref' ? 'خصم الترحيب' : `كود <b class="en-inline">${esc(d.promo.code)}</b>:`} <b>${esc(d.promo.percent)}٪</b> على دفعتك${d.promo.via === 'ref' ? ' الأولى' : ' القادمة'}. ${d.promo.via === 'ref' ? '' : '<button type="button" class="link-btn tiny" id="promoDrop">إلغاء</button>'}</p>` : ''}
        ${d.guest ? '<p class="small" style="margin:0">سجّل حساب مجاني أولًا (يأخذ دقيقة وتنحفظ كلماتك)، ثم ارجع هنا للاشتراك.</p><a class="btn primary" href="/register">سجّل حساب مجاني</a>' : d.payments_ready ? '<button class="btn primary" id="payBtn" type="button">اشترك</button>' : '<p class="tiny muted" style="margin:0">الدفع بيتفعّل قريبًا.</p>'}
        <p class="tiny muted" style="margin:0;text-align:center">ولك فرصة تجرّب وتشوف.</p>
      </div>`;
    const usage = `<div class="stack" style="gap:3px"><div class="row between small"><span>${d.status.active ? '⭐ أنت مشترك' + (d.status.until ? ` · ساري حتى <b>${esc(dateTxt(d.status.until))}</b>` : '') : 'حسابك مجاني'}</span><b class="en-inline">${mins(w.used_sec)} / ${mins(w.limit_sec)} د</b></div><div class="bar"><span style="width:${pct}%"></span></div></div>`;
    box.innerHTML = `${usage}${buy}${features}${d.status.active ? '<button class="btn bad sm" id="cancelBtn" style="justify-self:center">إلغاء الاشتراك</button>' : ''}`;
    box.classList.add('stack');
    box.querySelector('#promoDrop')?.addEventListener('click', async () => { try { await api.dropCode(); draw(); } catch (err) { toast(err.message); } });
    // «اشترك» → a small window asks for the mobile number (and a discount code) → «تم» → the payment page
    const openPay = (chosen) => payWindow(d, chosen || box.querySelector('input[name="plan"]:checked')?.value || 'yearly', { onFree: () => { celebrate = true; draw(); } });
    box.querySelector('#payBtn')?.addEventListener('click', () => openPay());
    // the quicker way: tapping a plan itself opens the window (when paying is possible)
    if (d.payments_ready && !d.guest) box.querySelectorAll('input[name="plan"]').forEach((r) => r.addEventListener('change', () => openPay(r.value)));
    box.querySelector('#cancelBtn')?.addEventListener('click', async () => {
      if (!confirm('تبي تلغي الاشتراك؟')) return;
      try { await api.cancelSubscription(); toast('تم الإلغاء'); draw(); } catch (err) { toast(err.message); }
    });
  };
  try { await draw(); } catch (err) { box.innerHTML = `<p class="small muted">${esc(err.message)}</p>`; }
}

/** 🎉 «تم الاشتراك»: a full-screen moving card — a check that draws itself, falling confetti, the dates. Tap or wait to close. */
function party(status, next = '') {
  document.querySelector('.sub-party')?.remove();
  const colors = ['#0ABAB5', '#FF8A24', '#E0262B', '#0B7F7B', '#FFD166', '#7FDCD7'];
  const bits = Array.from({ length: 36 }, (_, i) => `<i style="--x:${Math.round(Math.random() * 100)}%;--d:${(Math.random() * 1.2).toFixed(2)}s;--t:${(2.4 + Math.random() * 1.8).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;background:${colors[i % colors.length]}"></i>`).join('');
  const el = document.createElement('div');
  el.className = 'sub-party';
  el.setAttribute('role', 'status');
  el.innerHTML = `<div class="sp-confetti" aria-hidden="true">${bits}</div>
    <div class="sp-card"><svg viewBox="0 0 52 52" class="sp-check" aria-hidden="true"><circle cx="26" cy="26" r="23" fill="none"/><path d="M15 27l8 8 15-17" fill="none"/></svg>
      <b class="sp-t">تم الاشتراك بنجاح</b><span class="sp-s">مبروك، اشتراكك شغّال 🎉</span>
      ${status?.until ? `<span class="sp-d">ساري حتى <b>${esc(dateTxt(status.until))}</b></span>` : ''}<button type="button" class="btn primary sp-ok">تمام</button></div>`;
  document.body.appendChild(el);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 350); if (next) location.hash = next; }; // the clip she was opening opens now
  el.querySelector('.sp-ok').addEventListener('click', close);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  setTimeout(() => { if (el.isConnected) close(); }, 7000);
}
