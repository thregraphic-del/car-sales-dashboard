// Settings: how to reach us (email, WhatsApp) and «انضم لفريقنا» — a code for the member, the count of people who
// signed up with it, the balance and a payout request. The owner's panel is /admin.html.
import { api } from '../core/api.js';
import { state } from '../core/state.js';
import { esc, toast, openModal, copyText } from '../core/ui.js';

const SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  mail: SVG('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>'),
  wa: SVG('<path d="M20 11.5a8 8 0 0 1-11.9 7L4 19.5l1.1-4A8 8 0 1 1 20 11.5z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.4-2-1-1 .8a4.5 4.5 0 0 1-2-2l.8-1-1-2z"/>'),
  team: SVG('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.5-3.2 2.7-5 5.5-5s5 1.8 5.5 5"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18.5 14.4c1.6.7 2.6 2.2 3 4.6"/>'),
  panel: SVG('<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>'),
  copy: SVG('<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
};
const riyal = (cents) => `${(Number(cents || 0) / 100).toLocaleString('en', { maximumFractionDigits: 2 })} ريال`;
const waLink = (num, text) => `https://wa.me/${encodeURIComponent(num)}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

/** The «تواصل معنا» + «انضم لفريقنا» card for the settings page. */
export function teamCardHtml(cfg) {
  const c = cfg.contact || {};
  const rows = [];
  if (c.whatsapp) rows.push(`<a class="tm-contact" href="${esc(waLink(c.whatsapp, 'السلام عليكم، عندي استفسار عن 3Goal'))}" target="_blank" rel="noopener"><span class="tm-ic wa">${IC.wa}</span><span><b>واتساب</b><span class="tiny muted en-inline">+${esc(c.whatsapp)}</span></span></a>`);
  if (c.email) rows.push(`<a class="tm-contact" href="mailto:${esc(c.email)}?subject=${encodeURIComponent('استفسار عن 3Goal')}"><span class="tm-ic mail">${IC.mail}</span><span><b>الإيميل</b><span class="tiny muted en-inline">${esc(c.email)}</span></span></a>`);
  return `<div class="card stack tm-card" style="grid-column:1/-1">
    <b>تواصل معنا</b>
    ${rows.length ? `<div class="tm-contacts">${rows.join('')}</div>` : (cfg.can_set_paid ? '<p class="tiny muted" style="margin:0">أضف إيميلك ورقم الواتساب من لوحة التحكم (الإعدادات) وبيظهرون هنا لكل المستخدمين.</p>' : '<p class="tiny muted" style="margin:0">قريبًا.</p>')}
    ${cfg.can_set_paid ? '<a class="tm-join" href="/admin.html"><span class="tm-ic">'+IC.panel+'</span><span><b>لوحة التحكم</b><span class="tiny muted">العملاء والفريق والمبالغ والتحليلات والأسعار (لك أنت فقط)</span></span></a>' : ''}
    <button type="button" class="tm-join" id="joinTeam"><span class="tm-ic team">${IC.team}</span><span><b>كودي</b><span class="tiny muted">كودك ورابطك الخاص · شوف كم دخلوا ودفعوا واربح عمولة عن كل مشترك</span></span></button>
  </div>`;
}

export function bindTeamCard(view) {
  view.querySelector('#joinTeam')?.addEventListener('click', openTeam);
}

export async function openTeam() {
  // not registered yet → the sign-up page first (the team code needs an account)
  if (state.user?.guest) { toast('سجّل حسابك أولًا ثم ارجع لهنا'); location.href = '/register'; return; }
  let me;
  try {
    me = (await api.teamMe()).member;
    if (!me) me = (await api.teamJoin({})).member; // automatic: name / email / phone come from the account
  } catch (err) { return toast(err.message); }
  const box = openModal('<div class="tm-modal" id="tmBody"><p class="muted"><span class="spinner"></span></p></div>');
  const body = box.querySelector('#tmBody');
  const showMe = () => {
    const link = `${location.origin}/register?ref=${encodeURIComponent(me.code)}`;
    const st = me.stats || {};
    const STAT = { pending: ['قيد المراجعة', 'warn'], paid: ['تم التحويل ✓', 'good'], rejected: ['مرفوض', 'bad'] };
    const rate = me.rates?.commission ? (me.rates.commission.mode === 'percent' ? `${me.rates.commission.value}٪` : riyal(me.rates.commission.value * 100)) : '—';
    const cell = (n, label) => `<div><b>${n}</b><span class="tiny muted">${label}</span></div>`;
    const bank = me.bank || {};
    body.innerHTML = `<h3 style="margin:0 0 10px">كودي</h3>
      <div class="tm-opt"><div class="tm-code"><span class="tiny muted">كودك</span><b class="en-inline" id="tmCode">${esc(me.code)}</b>
          <button type="button" class="btn sm ghost" id="tmCopy" aria-label="نسخ الكود" title="نسخ الكود">${IC.copy} نسخ</button></div></div>
      <div class="tm-opt"><div class="tm-link"><div class="row" style="gap:8px"><input class="input en" id="tmLink" readonly value="${esc(link)}" aria-label="رابطك الخاص"><button type="button" class="btn sm" id="tmCopyLink">نسخ الرابط</button></div></div></div>
      <p class="tm-note" style="text-align:center;margin:10px 0"><b>شاركه وينحسب لك عن كل مشترك 🎯</b>${me.rates ? `<span class="tiny muted" style="display:block">كل من يدخل برابطك أو كودك ياخذ خصم ${me.rates.discount}٪ على أول اشتراك، وتربح أنت ${rate} من دفعته.</span>` : ''}</p>
      <button type="button" class="btn lg tm-share" id="tmShare">شارك رابطك وكودك</button>
      <h4 style="margin:16px 0 6px">إحصائياتي</h4>
      <div class="tm-stats tm-stats2">
        ${cell(st.visits ?? 0, 'دخلوا من الرابط')}${cell(st.signups_link ?? 0, 'سجّلوا من الرابط')}${cell(st.signups_code ?? 0, 'استخدموا الكود')}
        ${cell(st.payers ?? 0, 'دفعوا واشتركوا')}${cell(st.monthly ?? 0, 'اشتراكات شهرية')}${cell(st.yearly ?? 0, 'اشتراكات سنوية')}
        ${cell(riyal(st.revenue_cents), 'إجمالي المبيعات')}${cell(rate, 'نسبة عمولتي')}${cell(riyal(me.earned), 'إجمالي أرباحي')}</div>
      <h4 style="margin:16px 0 6px">محفظتي</h4>
      <div class="tm-stats tm-stats2">${cell(riyal(me.available), 'المتاح للسحب')}${cell(riyal(me.pending), 'قيد المراجعة')}${cell(riyal(me.paid), 'سحبته سابقًا')}</div>
      <p class="tiny muted" style="margin:6px 0 10px">أقل مبلغ للسحب ${riyal(me.min_payout_cents)}. لا يتم السحب تلقائيًا: نراجع طلبك ونحوّل لك يدويًا.</p>
      <button type="button" class="btn primary lg" id="tmPay" ${me.can_request ? '' : 'disabled'}>سحب أرباحي${me.can_request ? ` (${riyal(me.available)})` : ''}</button>
      <form class="stack hidden" id="tmForm" style="gap:8px;margin-top:10px" autocomplete="off">
        <label class="field" style="margin:0"><span class="tiny muted">المبلغ (ريال)</span><input class="input num" id="tmAmt" type="number" inputmode="decimal" step="0.01" min="${me.min_payout_cents / 100}" max="${me.available / 100}" value="${me.available / 100}" required></label>
        <label class="field" style="margin:0"><span class="tiny muted">اسم صاحب الحساب البنكي</span><input class="input" id="tmHolder" maxlength="60" value="${esc(bank.holder || '')}" required></label>
        <label class="field" style="margin:0"><span class="tiny muted">اسم البنك</span><input class="input" id="tmBank" maxlength="40" value="${esc(bank.bank || '')}" required></label>
        <label class="field" style="margin:0"><span class="tiny muted">رقم الآيبان (IBAN)</span><input class="input en" id="tmIban" dir="ltr" maxlength="34" placeholder="SA…" value="${esc(bank.iban || '')}" required></label>
        <button type="submit" class="btn primary lg">تأكيد طلب السحب</button></form>
      <div class="alert good hidden" id="tmSent" role="status"></div>
      ${me.requests.length ? `<h4 style="margin:16px 0 6px">سجل السحب</h4><ul class="tm-list">${me.requests.map((r) => `<li>${riyal(r.amount_cents)}<span class="chip ${STAT[r.status]?.[1] || ''}">${STAT[r.status]?.[0] || r.status}</span><span class="tiny muted">${esc(String(r.decided_at || r.created_at).slice(0, 10))}${r.status === 'rejected' && r.note ? ` · ${esc(r.note)}` : ''}</span></li>`).join('')}</ul>` : ''}
      <p class="tiny muted" style="margin:12px 0 0">لخصوصية العملاء، ما نعرض لك إيميلاتهم ولا أرقامهم.</p>`;
    body.querySelector('#tmCopy').addEventListener('click', async () => toast((await copyText(me.code)) ? 'نسخنا الكود ✓' : 'ما قدرنا ننسخ'));
    body.querySelector('#tmShare').addEventListener('click', async () => {
      const text = `سجّل في 3Goal وتعلّم الإنجليزي من يوتيوب 🎯\nالرابط: ${link}\nأو اكتب كودي عند التسجيل: ${me.code}`;
      try { if (navigator.share) { await navigator.share({ text }); return; } } catch (err) { if (err?.name === 'AbortError') return; }
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    });
    body.querySelector('#tmCopyLink').addEventListener('click', async () => toast((await copyText(link)) ? 'نسخنا الرابط ✓' : 'ما قدرنا ننسخ'));
    body.querySelector('#tmPay')?.addEventListener('click', () => { body.querySelector('#tmForm').classList.toggle('hidden'); body.querySelector('#tmHolder').focus(); });
    body.querySelector('#tmForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.currentTarget.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        me = (await api.teamPayout({ amount: Number(body.querySelector('#tmAmt').value), holder: body.querySelector('#tmHolder').value, bank: body.querySelector('#tmBank').value, iban: body.querySelector('#tmIban').value })).member;
        showMe();
        const el = body.querySelector('#tmSent');
        el.textContent = 'وصل طلب السحب ✓ حالته: قيد المراجعة. نرسل لك إشعار أول ما نحوّل المبلغ.';
        el.classList.remove('hidden');
      } catch (err) { toast(err.message); btn.disabled = false; }
    });
    api.teamAck().catch(() => {});
  };
  showMe();
}
