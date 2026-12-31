// ⭐ «اشتراكي»: today's minutes, the two plans (monthly / yearly) paid through TuwaiqPay, a discount code, and cancelling.
// Paying opens TuwaiqPay's page; coming back, the page waits for the payment notice (the server's proof) and then shows the new state.
import { api } from '../core/api.js';
import { esc, icon, toast } from '../core/ui.js';

const mins = (s) => Math.floor((Number(s) || 0) / 60);
const dateTxt = (iso) => (iso ? new Date(iso).toLocaleDateString('ar-SA', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

export async function render(view) {
  view.innerHTML = `<div class="page-head compact"><div><h1>اشتراكي</h1></div><a class="btn sm ghost" href="#/settings">${icon.prev} رجوع</a></div>
    <div class="stack" id="subBox"><p class="muted small">جاري التحميل…</p></div>`;
  const box = view.querySelector('#subBox');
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
    const status = d.status.active
      ? `<span class="chip">${d.status.trial ? 'تجربة مجانية' : '⭐ مشترك'}</span> ${d.status.until ? `<div class="small" style="margin-top:4px">${d.status.since ? `مشترك من <b>${esc(dateTxt(d.status.since))}</b> إلى ` : 'ينتهي اشتراكك في '}<b>${esc(dateTxt(d.status.until))}</b></div>` : ''}`
      : '<span class="chip">حساب مجاني</span>';
    const hero = celebrate && d.status.active ? `<div class="card stack sub-hero"><div class="big">🎉🥳🎊</div><b style="font-size:20px">تم الاشتراك بنجاح، مبروك!</b><p class="small" style="margin:0">${d.status.since ? `اشتراكك من <b>${esc(dateTxt(d.status.since))}</b> إلى ` : 'اشتراكك ينتهي في '}<b>${esc(dateTxt(d.status.until))}</b>. صار عندك ٢٠٠ دقيقة باليوم 🚀</p></div>` : '';
    box.innerHTML = `${hero}
      <div class="card stack">
        <b>حالتك</b>${status}
        <div class="stack" style="gap:4px">
          <div class="row between small"><span>مشاهدة اليوم</span><b class="en-inline">${mins(w.used_sec)} / ${mins(w.limit_sec)} دقيقة</b></div>
          <div class="bar"><span style="width:${pct}%"></span></div>
          <p class="tiny muted" style="margin:0">${w.subscribed ? 'حد المشتركين ٢٠٠ دقيقة باليوم.' : 'الحساب المجاني ١٠ دقايق باليوم. الاشتراك يرفعها إلى ٢٠٠ دقيقة.'} ${d.status.active ? '' : 'والمقطع اللي فتحتيه قبل ما يخلص الحد يكمل.'}</p>
        </div>
      </div>
      <div class="card stack" id="planCard">
        <b>${d.status.active ? 'تمديد الاشتراك' : 'اشترك'}</b>
        ${d.pending && !d.late ? '<p class="small" style="margin:0">⏳ نتأكد من دفعتك… لحظات.</p>' : ''}
        ${d.late ? '<p class="small" style="margin:0">ما وصلنا تأكيد الدفع بعد. جرّب <a href="#/subscription" onclick="location.reload();return false">تحديث الصفحة</a>، وإذا انسحب المبلغ ولم يتفعّل اشتراكك راسلنا واتساب 0537248302 وبنفعّله لك فورًا.</p>' : ''}
        <div class="stack" style="gap:8px">${d.plans.map((p, i) => `<label class="card row between" style="padding:10px 12px;cursor:pointer;gap:10px"><span class="row" style="gap:8px"><input type="radio" name="plan" value="${esc(p.id)}" ${i === 0 ? 'checked' : ''}> <b>${esc(p.name)}</b></span><span>${d.promo ? `<s class="small muted en-inline">${esc(p.price)}</s> ` : ''}<b class="en-inline" style="font-size:20px">${esc(p.pay_price ?? p.price)}</b> <span class="small">ريال / ${esc(p.period)}</span></span></label>`).join('')}</div>
        <ul class="tiny muted" style="margin:0;padding-inline-start:18px;line-height:1.9"><li>٢٠٠ دقيقة مشاهدة باليوم</li><li>تدفع مرة لكل فترة، وما ينسحب منك شي تلقائي</li><li>الدفع بمدى أو فيزا أو ماستر أو أمريكان إكسبرس، والتفعيل فوري بعد الدفع</li></ul>
        ${d.guest ? '<p class="small" style="margin:0">سجّل حساب أولًا (من الإعدادات) ثم ارجع هنا للاشتراك.</p>' : d.payments_ready ? `<label class="field" style="margin:0"><span class="tiny muted">رقم جوالك (تطلبه صفحة الدفع)</span><input class="input en" id="payPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0501234567" value="${esc(d.phone || '')}"></label>
        <button class="btn primary" id="payBtn">${d.status.active ? 'مدّد الاشتراك' : 'اشترك الحين'}</button>` : '<p class="tiny muted" style="margin:0">الدفع بيتفعّل قريبًا.</p>'}
        ${d.promo ? `<p class="small" style="margin:0">🏷️ ${d.promo.via === 'ref' ? 'خصم الترحيب' : `تم تطبيق كود <b class="en-inline">${esc(d.promo.code)}</b>:`} <b>${esc(d.promo.percent)}٪</b> على دفعتك${d.promo.via === 'ref' ? ' الأولى' : ' القادمة'}. ${d.promo.via === 'ref' ? '' : '<button type="button" class="link-btn tiny" id="promoDrop">إلغاء الكود</button>'}</p>` : ''}
        <button type="button" class="link-btn tiny" id="promoToggle" style="justify-self:start">عندك كود خصم؟</button>
        <div class="row hidden" id="promoRow" style="gap:8px;flex-wrap:wrap"><input class="input en" id="promoIn" placeholder="كود الخصم" style="flex:1;min-width:120px"><button class="btn" id="promoBtn" type="button">فعّل</button></div>
      </div>
      ${d.status.active ? '<div class="card stack"><b>الإلغاء</b><p class="tiny muted" style="margin:0">إذا ألغيتي، يبقى الاشتراك لين تنتهي الفترة المدفوعة ثم يرجع الحساب مجاني.</p><button class="btn bad" id="cancelBtn" style="justify-self:start">إلغاء الاشتراك</button></div>' : ''}`;
    // the code box stays hidden behind a small «عندك كود خصم؟» until it is needed
    box.querySelector('#promoToggle')?.addEventListener('click', (e) => {
      const row = box.querySelector('#promoRow');
      row.classList.toggle('hidden');
      e.currentTarget.classList.toggle('hidden', !row.classList.contains('hidden'));
      if (!row.classList.contains('hidden')) box.querySelector('#promoIn').focus();
    });
    box.querySelector('#promoBtn')?.addEventListener('click', async () => {
      try {
        const r = await api.redeemCode(box.querySelector('#promoIn').value.trim());
        toast(r.kind === 'percent' ? (r.promo.percent ? `تم تطبيق خصم ${r.promo.percent}٪ على دفعتك 🏷️` : 'تم تسجيل الكود ✓') : 'تم تفعيل الأيام المجانية ✓');
        draw();
      } catch (err) { toast(err.message); }
    });
    box.querySelector('#promoDrop')?.addEventListener('click', async () => { try { await api.dropCode(); draw(); } catch (err) { toast(err.message); } });
    box.querySelector('#payBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const r = await api.checkout(box.querySelector('input[name="plan"]:checked')?.value, box.querySelector('#payPhone')?.value || '');
        localStorage.setItem('pay.pending', JSON.stringify({ t: Date.now(), until: d.status.until || null })); // on coming back, wait for the payment notice
        location.href = r.link;
      } catch (err) { toast(err.message); btn.disabled = false; }
    });
    box.querySelector('#cancelBtn')?.addEventListener('click', async () => {
      if (!confirm('تبي تلغي الاشتراك؟')) return;
      try { await api.cancelSubscription(); toast('تم الإلغاء'); draw(); } catch (err) { toast(err.message); }
    });
  };
  try { await draw(); } catch (err) { box.innerHTML = `<p class="small muted">${esc(err.message)}</p>`; }
}
