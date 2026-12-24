// ⭐ «اشتراكي»: the plan, today's minutes, the 5-day trial and cancelling. The payment is not connected yet, so the trial button says so.
import { api } from '../core/api.js';
import { esc, icon, toast } from '../core/ui.js';

const mins = (s) => Math.floor((Number(s) || 0) / 60);
const dateTxt = (iso) => (iso ? new Date(iso).toLocaleDateString('ar-SA', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

export async function render(view) {
  view.innerHTML = `<div class="page-head compact"><div><h1>اشتراكي</h1></div><a class="btn sm ghost" href="#/settings">${icon.prev} رجوع</a></div>
    <div class="stack" id="subBox"><p class="muted small">جاري التحميل…</p></div>`;
  const box = view.querySelector('#subBox');
  const draw = async () => {
    const d = await api.subscription();
    const w = d.watch; const pct = Math.min(100, Math.round((100 * (w.used_sec || 0)) / (w.limit_sec || 1)));
    const status = d.status.active
      ? `<span class="chip">${d.status.trial ? 'تجربة مجانية' : 'مشترك'}</span> ${d.status.until ? `<div class="tiny muted">يتجدد أو ينتهي: ${esc(dateTxt(d.status.until))}</div>` : ''}`
      : '<span class="chip">حساب مجاني</span>';
    box.innerHTML = `
      <div class="card stack">
        <b>حالتك</b>${status}
        <div class="stack" style="gap:4px">
          <div class="row between small"><span>مشاهدة اليوم</span><b class="en-inline">${mins(w.used_sec)} / ${mins(w.limit_sec)} دقيقة</b></div>
          <div class="bar"><span style="width:${pct}%"></span></div>
          <p class="tiny muted" style="margin:0">${w.subscribed ? 'حد المشتركين ٢٠٠ دقيقة باليوم.' : 'الحساب المجاني ١٠ دقايق باليوم. الاشتراك يرفعها إلى ٢٠٠ دقيقة.'} ${d.status.active ? '' : 'والمقطع اللي فتحتيه قبل ما يخلص الحد يكمل.'}</p>
        </div>
      </div>
      ${d.status.active ? '' : `<div class="card stack">
        <b>${esc(d.plan.name)}</b>
        <div><b class="en-inline" style="font-size:26px">${esc(d.plan.price)}</b> <span>ريال / ${esc(d.plan.period)}</span></div>
        <ul class="tiny muted" style="margin:0;padding-inline-start:18px;line-height:1.9"><li>٢٠٠ دقيقة مشاهدة باليوم</li><li>تجديد تلقائي، وتقدر تلغي في أي وقت</li><li>تجربة مجانية ${d.plan.trial_days} أيام قبل أول دفعة</li></ul>
        <button class="btn primary" id="trialBtn">ابدأ التجربة المجانية (${d.plan.trial_days} أيام)</button>
        <button type="button" class="link-btn tiny" id="promoToggle" style="justify-self:start">عندك كود خصم؟</button>
        <div class="row hidden" id="promoRow" style="gap:8px;flex-wrap:wrap"><input class="input en" id="promoIn" placeholder="كود الخصم" style="flex:1;min-width:120px"><button class="btn" id="promoBtn" type="button">فعّل</button></div>
        ${d.payments_ready ? '' : '<p class="tiny muted" style="margin:0">الدفع ما انربط بعد، وبيتفعّل قريباً.</p>'}
      </div>`}
      ${d.status.active ? '<div class="card stack"><b>الإلغاء</b><p class="tiny muted" style="margin:0">إذا ألغيتي، يبقى الاشتراك لين تنتهي الفترة المدفوعة ثم يرجع الحساب مجاني.</p><button class="btn bad" id="cancelBtn" style="justify-self:start">إلغاء الاشتراك</button></div>' : ''}`;
    // the code box stays hidden behind a small «عندك كود خصم؟» until it is needed
    box.querySelector('#promoToggle')?.addEventListener('click', (e) => {
      const row = box.querySelector('#promoRow');
      row.classList.toggle('hidden');
      e.currentTarget.classList.toggle('hidden', !row.classList.contains('hidden'));
      if (!row.classList.contains('hidden')) box.querySelector('#promoIn').focus();
    });
    box.querySelector('#promoBtn')?.addEventListener('click', async () => {
      try { await api.redeemCode(box.querySelector('#promoIn').value.trim()); toast('تم تفعيل شهر مجاني ✓'); draw(); } catch (err) { toast(err.message); }
    });
    box.querySelector('#trialBtn')?.addEventListener('click', async () => {
      try { await api.subscribeTrial(); toast('تم تفعيل التجربة ✓'); draw(); } catch (err) { toast(err.message); }
    });
    box.querySelector('#cancelBtn')?.addEventListener('click', async () => {
      if (!confirm('تبي تلغي الاشتراك؟')) return;
      try { await api.cancelSubscription(); toast('تم الإلغاء'); draw(); } catch (err) { toast(err.message); }
    });
  };
  try { await draw(); } catch (err) { box.innerHTML = `<p class="small muted">${esc(err.message)}</p>`; }
}
