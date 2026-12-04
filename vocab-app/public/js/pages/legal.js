// 📜 السياسة والخصوصية والشروط — the owner writes them in the admin panel; this page only shows them.
import { api } from '../core/api.js';
import { esc, icon } from '../core/ui.js';

const body = (t) => (String(t || '').trim()
  ? String(t).trim().split(/\n\s*\n/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')
  : '<p class="muted">لم تُكتب بعد.</p>');

export async function render(view) {
  view.innerHTML = `<div class="page-head compact"><div><h1>السياسة والخصوصية والشروط</h1></div><a class="btn sm ghost" href="#/settings">${icon.prev} رجوع</a></div>
    <div class="card stack" id="legalBox"><p class="muted small">جاري التحميل…</p></div>`;
  try {
    const l = await api.legal();
    view.querySelector('#legalBox').innerHTML = `
      <h2 style="margin:0">سياسة الخصوصية</h2><div class="legal-text">${body(l.privacy)}</div>
      <div class="divider"></div>
      <h2 style="margin:0">الشروط والأحكام</h2><div class="legal-text">${body(l.terms)}</div>`;
  } catch (err) {
    view.querySelector('#legalBox').innerHTML = `<p class="small muted">${esc(err.message)}</p>`;
  }
}
