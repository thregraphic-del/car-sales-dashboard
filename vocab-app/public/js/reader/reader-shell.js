// The clip page, drawn at once as a shell (video box, lines) while its text is on its way — so the page is already
// "open" and arranged the moment a link is pasted or a clip is tapped; the real page replaces it.
import { esc } from '../core/ui.js';

const ID = /(?:youtu\.be\/|[?&]v=|\/(?:embed|shorts|live)\/)([\w-]{11})/;
export const youtubeIdOf = (url) => (String(url || '').match(ID) || [])[1] || '';

/** The shell's HTML. */
export function readerShell({ url = '', note = '' } = {}) {
  const yt = youtubeIdOf(url);
  return `<div class="rshell" aria-busy="true">
    <div class="rshell-video skeleton">${yt ? `<img src="https://i.ytimg.com/vi/${yt}/hqdefault.jpg" alt="" />` : ''}<span class="rshell-play"></span></div>
    <p class="rshell-note small muted" id="rshellNote" role="status">${esc(note)}</p>
    ${[88, 70, 94, 62, 82, 68, 90, 58].map((w) => `<div class="rshell-line skeleton" style="width:${w}%"></div>`).join('')}
  </div>`;
}

/**
 * Put the shell over a page whose other content is hidden (until close()) — used while a pasted link is being prepared.
 * @returns {{note(text:string):void, close():void}}
 */
export function openingShell(view, url) {
  view.classList.add('opening');
  const box = document.createElement('div');
  box.innerHTML = readerShell({ url, note: 'نجهّز الفيديو…' });
  const el = box.firstElementChild;
  view.prepend(el);
  return {
    note: (text) => { const n = el.querySelector('#rshellNote'); if (n) n.textContent = text; },
    close: () => { el.remove(); view.classList.remove('opening'); },
  };
}
