// Layout smoke test across screen sizes (phone / tablet, upright / sideways, desktop).
// Run:  node scripts/ui-smoke.mjs            (starts the app itself on a free port; needs Playwright installed)
// It opens the main pages at each size and fails on: a page error, sideways scrolling (content wider than the
// screen), an empty page, or a reader without its transcript. Nothing is changed in any data (a demo text is added).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node-tools/node_modules/playwright')); }

const PORT = 5200 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const stop = () => { try { server.kill(); } catch { /* gone */ } };
process.on('exit', stop);
for (let i = 0; i < 40; i += 1) { try { if ((await fetch(`${BASE}/api/config`)).ok) break; } catch { /* waiting */ } await new Promise((r) => setTimeout(r, 250)); }

const lines = Array.from({ length: 300 }, (_, i) => `${Math.floor(i / 30)}:${String((i * 2) % 60).padStart(2, '0')} We reveal the energy of number ${i} and go on every single day.`).join('\n');
const added = await (await fetch(`${BASE}/api/sources/youtube`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://youtu.be/HHHHHHHHHHH', transcript: lines }) })).json();

const SIZES = [
  ['phone 390×844', 390, 844], ['phone small 360×640', 360, 640], ['phone sideways 844×390', 844, 390],
  ['tablet 820×1180', 820, 1180], ['tablet sideways 1180×820', 1180, 820], ['desktop 1440×900', 1440, 900],
];
const ROUTES = ['#/', '#/add', '#/words', '#/words?tab=practice', '#/settings', '#/subscription', '#/legal', `#/source/${added.source_id}`];

const browser = await chromium.launch();
const problems = [];
let checked = 0;
for (const [label, w, h] of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 1000 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  for (const route of ROUTES) {
    errs.length = 0;
    await page.goto(`${BASE}/${route}`);
    await page.waitForTimeout(1800);
    // first-visit tours/onboarding cards are skipped so they do not hide the page
    for (let k = 0; k < 4; k += 1) { const s = await page.$('text=تخطّي'); if (!s || !(await s.isVisible().catch(() => false))) break; await s.click().catch(() => {}); await page.waitForTimeout(200); }
    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const view = document.querySelector('#view, main, .view') || document.body;
      return { overflow: de.scrollWidth - innerWidth, text: (view.innerText || '').trim().length, lines: document.querySelectorAll('.line').length };
    });
    checked += 1;
    const why = [];
    if (errs.length) why.push(`page error: ${errs[0].slice(0, 80)}`);
    if (m.overflow > 2) why.push(`sideways scroll (+${m.overflow}px)`);
    if (m.text < 5) why.push('empty page');
    if (route.startsWith('#/source/') && m.lines < 250) why.push(`transcript incomplete (${m.lines} of 300 lines)`);
    if (why.length) problems.push(`${label} ${route}: ${why.join('; ')}`);
  }
  await ctx.close();
}
// The expanded screen on a tablet, turned sideways and back: the transcript must stay on screen.
{
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const metrics = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await metrics(820, 1180);
  await page.goto(`${BASE}/#/source/${added.source_id}`);
  await page.waitForTimeout(2500);
  await page.click('#focusBtn');
  await page.waitForTimeout(600);
  for (const [w, h, name] of [[1180, 820, 'sideways'], [820, 1180, 'upright again']]) {
    await metrics(w, h);
    await page.evaluate(() => { scrollTo(0, 400); dispatchEvent(new Event('orientationchange')); }); // like Safari: a stale scroll position
    await page.waitForTimeout(1500);
    const m = await page.evaluate(() => { const r = document.querySelector('#lines')?.getBoundingClientRect(); return { h: Math.round(r?.height || 0), top: Math.round(r?.top ?? 9999), y: Math.round(scrollY), vh: innerHeight }; });
    checked += 1;
    if (m.h < 150 || m.top > m.vh - 100 || m.y > 5) problems.push(`expanded screen, tablet ${name}: transcript not on screen (height ${m.h}, top ${m.top}, scrollY ${m.y})`);
  }
  await ctx.close();
}
await browser.close();
stop();
console.log(`${checked} page views checked (${SIZES.length} sizes × ${ROUTES.length} pages)`);
if (problems.length) { console.log('PROBLEMS:'); problems.forEach((p) => console.log(' -', p)); process.exit(1); }
console.log('all fine: no page errors, no sideways scrolling, no empty pages, full transcript');
