// ⭐ «اشتراكي»: today's minutes, the two plans (monthly / yearly) paid through TuwaiqPay, a discount code, and cancelling.
// Paying opens TuwaiqPay's page; coming back, the page waits for the payment notice (the server's proof) and then shows the new state.
import { api } from '../core/api.js';
import { esc, icon, toast, openModal, closeModal } from '../core/ui.js';

const mins = (s) => Math.floor((Number(s) || 0) / 60);
const dateTxt = (iso) => (iso ? new Date(iso).toLocaleDateString('ar-SA', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** The standalone page (where the payment page sends the customer back to). */
export async function render(view) {
  view.innerHTML = `<div class="page-head compact"><div><h1>اشتراكي</h1></div><a class="btn sm ghost" href="#/settings">${icon.prev} رجوع</a></div>
    <div class="stack" id="subBox"><p class="muted small">جاري التحميل…</p></div>`;
  return mount(view.querySelector('#subBox'));
}

/** 🚧 The day's minutes are over: say so kindly, and put the plans right here so the decision is one tap away. */
export async function limitScreen(view) {
  view.innerHTML = `<div class="card stack lim-card"><div class="big" aria-hidden="true">⏱</div><b class="lim-t" id="limT">خلصت تجربتك اليوم</b>
    <p class="small ink-2" id="limP" style="margin:0"></p><div class="stack" id="limBox"></div>
    <a class="link-btn tiny" href="#/" style="justify-self:center">ارجع بكرة</a></div>`;
  let d = null; try { d = await api.subscription(); } catch { /* the text below stays generic */ }
  const mp = d?.plans?.find((x) => x.id === 'monthly');
  const sub = d?.status?.active;
  view.querySelector('#limT').textContent = sub ? 'خلصت دقائق اليوم' : 'خلصت التجربة · ١٠ دقايق';
  view.querySelector('#limP').textContent = sub ? `وصلت حد اليوم (${mins(d.watch.limit_sec)} دقيقة). ارجع بكرة وتكمل.` : `ارجع بكرة، أو كمّل الحين: اشترك بـ${mp?.price ?? 6} ريال لشهر كامل و٢٠٠ دقيقة يوميًا.`;
  if (!sub) await mount(view.querySelector('#limBox'));
}

/** The whole subscription block, drawn into `box` (the «اشتراكي» section of the settings page opens it in place; the page above uses it too). */
export async function mount(box) {
  let pollUntil = null;
  let celebrate = false; // set when coming back from a payment that has just been switched on: a happy card instead of a small toast
  const draw = async () => {
    const d = await api.subscription();
    // coming back from the payment page: the subscription is switched on by TuwaiqPay's notice, which can take a few seconds
    const mark = (() => { try { return JSON.parse(localStorage.getItem('pay.pending') || 'null'); } catch { return null; } })();
    if (mark && (Date.now() - mark.t > 30 * 60000 || (d.status.until || null) !== (mark.until || null))) {
      localStorage.removeItem('pay.pending');
      if ((d.status.until || null) !== (mark.until || null) && Date.now() - mark.t <= 30 * 60000) celebrate = true;
    } else if (mark) {
      d.pending = true;
      if (!mark.until_t) { mark.until_t = Date.now() + 2 * 60000; localStorage.setItem('pay.pending', JSON.stringify(mark)); } // the 2 minutes of waiting count from the first time back here, not from every reload
      pollUntil ??= mark.until_t;
      if (Date.now() < pollUntil) setTimeout(() => { if (box.isConnected) draw().catch(() => {}); }, 4000);
      else d.late = true; // two minutes and no notice yet: say so instead of waiting forever
    }
    const w = d.watch; const pct = Math.min(100, Math.round((100 * (w.used_sec || 0)) / (w.limit_sec || 1)));
    if (celebrate && d.status.active) { celebrate = false; party(d.status); }
    const monthly = d.plans.find((p) => p.id === 'monthly'); const yearly = d.plans.find((p) => p.id === 'yearly');
    const save = monthly && yearly && monthly.price > 0 ? Math.round(100 * (1 - yearly.price / (12 * monthly.price))) : 0; // what the yearly plan saves against twelve months
    const planCard = (p, i) => {
      const cut = p.pay_price != null && p.pay_price < p.price;
      return `<label class="sub-plan${p.id === 'yearly' ? ' best' : ''}"><input type="radio" name="plan" value="${esc(p.id)}" ${p.id === 'yearly' ? 'checked' : ''}>
        ${p.id === 'yearly' && save > 0 ? `<span class="sub-ribbon">عرض قوي · خصم ${save}٪</span>` : ''}
        <span class="sub-plan-name">${esc(p.period || p.name)}</span>
        <span class="sub-plan-price">${cut ? `<s class="muted">${esc(p.price)}</s> ` : ''}<b class="num">${esc(cut ? p.pay_price : p.price)}</b> <small>ريال</small></span></label>`;
    };
    const features = `<details class="sub-feat"><summary>مميزات الاشتراك</summary>
        <ul><li>شوف الكلمات باللغتين.</li><li>احفظ الكلمات اللي تهمك.</li><li>تدرب عليها بالألعاب.</li><li>افهم المقاطع واستخرج ملخصاتها ومقتطفاتها.</li><li>تابع تقدمك في تعلم اللغة.</li></ul>
        <p class="sub-quote">شوف، افهم، واستفد… ومع التعرّض المستمر تتعلّم مثل ما تعلّمت لغتك الأم.</p></details>`;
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
    // «اشترك» → a small window asks for the mobile number (and a discount code, if there is one) → «تم» → the payment page
    const openPay = (chosen) => {
      const planId = chosen || box.querySelector('input[name="plan"]:checked')?.value || 'yearly';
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
            if (r.kind === 'days') { closeModal(); celebrate = true; toast('تم تفعيل الأيام المجانية ✓'); draw(); return; } // free days: no payment needed
            if (r.promo?.percent) toast(`تم تطبيق خصم ${r.promo.percent}٪ 🏷️`);
          }
          const r = await api.checkout(planId, phone);
          localStorage.setItem('pay.pending', JSON.stringify({ t: Date.now(), until: d.status.until || null })); // on coming back, wait for the payment notice
          location.href = r.link;
        } catch (err) { toast(err.message); btn.disabled = false; }
      });
    };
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
function party(status) {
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
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 350); };
  el.querySelector('.sp-ok').addEventListener('click', close);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  setTimeout(() => { if (el.isConnected) close(); }, 7000);
}
