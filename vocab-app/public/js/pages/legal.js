// 📜 Prices, terms, privacy, refund, contact — five sections, each in small grey text. The owner edits every section in the admin
// panel (Content → Policies); this page only shows them. The same view is used by the public page /legal.html (no sign-in needed).
import { api } from '../core/api.js';
import { esc, icon } from '../core/ui.js';

/** One section's text → paragraphs (blank line = new paragraph); «1. title» lines are bold and «- item» lines get a bullet. */
export const legalBody = (t) => (String(t || '').trim()
  ? String(t).trim().split(/\n\s*\n/).map((p) => {
    // «- item» lines are blocks of their own, so no <br> goes next to them
    let html = '';
    let prevBlock = true;
    for (const line of p.trim().split('\n')) {
      const l = line.trim();
      const li = /^[-•]\s/.test(l);
      const piece = /^[0-9٠-٩]+[.)]\s/.test(l) ? `<b>${esc(l)}</b>` : li ? `<span class="li">• ${esc(l.replace(/^[-•]\s+/, ''))}</span>` : esc(l);
      html += (prevBlock || li ? '' : '<br>') + piece;
      prevBlock = li;
    }
    return `<p>${html}</p>`;
  }).join('')
  : '<p>لم تُكتب بعد.</p>');

/** Draws the sections (and the quick links) into `host`. */
export async function renderLegal(host) {
  host.innerHTML = '<p class="muted small">جاري التحميل…</p>';
  try {
    const { sections } = await api.legal();
    host.innerHTML = `<nav class="legal-nav" aria-label="أقسام الصفحة">${sections.map((s) => `<button type="button" class="legal-chip" data-go="${esc(s.key)}">${esc(s.title)}</button>`).join('')}</nav>
      ${sections.map((s) => `<section class="legal-sec" id="legal-${esc(s.key)}"><h2>${esc(s.title)}</h2><div class="legal-text">${legalBody(s.text)}</div></section>`).join('')}`;
    host.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => host.querySelector(`#legal-${b.dataset.go}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
    const want = decodeURIComponent((location.hash.match(/legal-([a-z]+)$/) || location.search.match(/[?&]s=([a-z]+)/) || [])[1] || '');
    if (want) host.querySelector(`#legal-${want}`)?.scrollIntoView({ block: 'start' });
  } catch (err) {
    host.innerHTML = `<p class="small muted">${esc(err.message)}</p>`;
  }
}

export async function render(view) {
  view.innerHTML = `<div class="page-head compact"><div><h1>السياسات والشروط</h1></div><a class="btn sm ghost" href="#/settings">${icon.prev} رجوع</a></div>
    <div class="card stack" id="legalBox"></div>`;
  await renderLegal(view.querySelector('#legalBox'));
}
