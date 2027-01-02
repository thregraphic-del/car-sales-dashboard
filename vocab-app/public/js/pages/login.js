// Sign in / create an account. The very first account on a new site is the
// administrator (it may need the setup code); later learners register with
// their own username (and the invite code when the site uses one).
// Reachable as /login and /register.
import { api } from '../core/api.js';
import { esc } from '../core/ui.js';

const refSrc = () => { try { return localStorage.getItem('lt.ref.src') || ''; } catch { return ''; } };
const refCode = () => { try { return localStorage.getItem('lt.ref') || ''; } catch { return ''; } };

export async function render(view, { onDone, mode: initial, status: given }) {
  const status = given || await api.authStatus();
  const first = !status.owner_exists;
  let mode = first ? 'register' : initial === 'register' && status.registration !== 'closed' ? 'register' : 'login';

  const draw = () => {
    const reg = mode === 'register';
    const needCode = first ? status.setup_code_required : status.registration_code_required;
    view.className = 'view page-login';
    view.innerHTML = `
    <div class="auth-wrap">
      <div class="brand"><img class="brand-logo" src="/img/3goal-mark-64.png" alt="" width="44" height="44"><div><div class="brand-name">3Goal</div><div class="brand-sub">مفردات حقيقية من يوتيوب</div></div></div>
      <div class="card stack">
        ${first ? '' : `<div class="segmented" role="tablist" style="justify-self:start">
          <button type="button" data-mode="login" class="${reg ? '' : 'active'}" role="tab" aria-selected="${!reg}">تسجيل الدخول</button>
          ${status.registration !== 'closed' ? `<button type="button" data-mode="register" class="${reg ? 'active' : ''}" role="tab" aria-selected="${reg}">حساب جديد</button>` : ''}
        </div>`}
        <h2 style="margin:0">${first ? 'إنشاء أول حساب' : reg ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}</h2>
        ${status.guest && reg ? '<div class="alert info"><span>✨ كل اللي سويته كضيف — كلماتك ومقاطعك وتقدّمك — ينتقل لحسابك الجديد.</span></div>' : ''}
        ${first
          ? `<p class="small ink-2">هذا أول حساب في الموقع، وسيكون حساب <b>المسؤول</b>. بعده يستطيع كل شخص إنشاء حسابه الخاص، ولكل حساب كلماته وتقدّمه المنفصل تمامًا.</p>
             ${needCode ? '<p class="tiny muted">تجد رمز الإعداد في حسابك على Netlify: المشروع ← Project configuration ← Environment variables ← <span class="en-inline">SETUP_CODE</span>.</p>' : ''}`
          : reg
            ? ''
            : '<p class="small ink-2">ادخل وكمّل من وين ما وقفت.</p>'}
        <form id="authForm" autocomplete="on">
          ${reg && needCode ? `<label class="field">${first ? 'رمز الإعداد' : 'رمز الدعوة'}<input class="input en" id="code" autocomplete="one-time-code" required></label>` : ''}
          ${reg ? '<label class="field">الإيميل <span class="tiny muted">(مهم: بدونه ما تقدر تسترجع حسابك إذا نسيت كلمة المرور)</span><input class="input en" id="email" type="email" autocomplete="email" required maxlength="200"></label>' : ''}
          ${reg ? '' : '<label class="field">الإيميل<input class="input en" id="user" type="email" autocomplete="email" required maxlength="200"></label>'}
          <label class="field">كلمة المرور<span class="pw-wrap"><input class="input en" id="pass" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" ${reg ? 'minlength="4" maxlength="7"' : ''} required><button type="button" class="pw-eye" id="pwEye" aria-label="إظهار كلمة المرور">👁</button></span></label>
          <div class="alert bad hidden" id="err" role="alert"></div>
          <button class="btn primary" type="submit" id="go">${reg ? 'إنشاء الحساب والدخول' : 'دخول'}</button>
        </form>
        ${reg ? '' : '<button type="button" class="link-btn" id="forgot" style="justify-self:start">نسيت كلمة المرور؟</button>'}
        ${status.guest_allowed && !status.guest ? '<a class="link-btn" href="/" style="justify-self:start">أو جرّب الموقع بدون تسجيل ←</a>' : ''}
        ${status.guest ? '<a class="link-btn" href="/" style="justify-self:start">← رجوع للموقع (كضيف)</a>' : ''}
        ${reg && !first ? `<div class="refbox"><button type="button" class="ref-toggle" id="refToggle" aria-expanded="false"><span aria-hidden="true">🎟</span> عندك كود؟</button>
          <label class="field hidden" id="refRow"><span class="tiny muted">كود فريق أو صديق (اختياري)</span><input class="input en" id="refcode" autocomplete="off" autocapitalize="characters" maxlength="20" placeholder="ABC" value="${esc(refCode())}"></label></div>` : ''}
      </div>
      <p class="legal-links"><a href="/legal.html?s=terms">الشروط والأحكام</a>·<a href="/legal.html?s=privacy">الخصوصية</a>·<a href="/legal.html?s=refund">الاسترجاع</a>·<a href="/legal.html?s=pricing">الأسعار</a>·<a href="/legal.html?s=contact">تواصل معنا</a></p>
    </div>`;
    const $ = (s) => view.querySelector(s);
    ($('#user') || $('#email')).focus();
    $('#refToggle')?.addEventListener('click', (e) => {
      const row = $('#refRow'); row.classList.toggle('hidden');
      e.currentTarget.setAttribute('aria-expanded', String(!row.classList.contains('hidden')));
      if (!row.classList.contains('hidden')) $('#refcode').focus();
    });
    $('#pwEye')?.addEventListener('click', () => { const p = $('#pass'); p.type = p.type === 'password' ? 'text' : 'password'; });
    view.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
      mode = b.dataset.mode;
      history.replaceState(null, '', `/${mode === 'register' ? 'register' : 'login'}${location.hash}`);
      draw();
    }));
    $('#forgot')?.addEventListener('click', () => forgot($('#user').value.trim()));
    $('#authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#go');
      btn.disabled = true;
      $('#err').classList.add('hidden');
      try {
        const sent = reg ? await api.register({ password: $('#pass').value, code: $('#code')?.value.trim(), email: $('#email')?.value.trim(), ref: ($('#refcode')?.value.trim() || refCode() || '').toUpperCase() || undefined, ref_source: $('#refcode')?.value.trim() ? 'code' : (refSrc() === 'code' ? 'code' : 'link') }) : await api.login($('#user').value.trim(), $('#pass').value);
        if (sent?.verify) { // the code is in the email: confirm first (a team code typed here is kept, and counted for its owner once the account is in)
          try { const rc = $('#refcode')?.value.trim(); if (rc) { localStorage.setItem('lt.ref', rc.toUpperCase().slice(0, 20)); localStorage.setItem('lt.ref.src', 'code'); } } catch { /* ignore */ }
          verifyScreen(view, sent.email, onDone); return;
        }
        if (/^\/(login|register)\/?$/.test(location.pathname)) history.replaceState(null, '', `/${location.hash}`);
        if (reg) { try { localStorage.removeItem('lt.ref'); } catch { /* ignore */ } }
        view.innerHTML = '';
        onDone();
      } catch (err) {
        $('#err').innerHTML = esc(err.message);
        $('#err').classList.remove('hidden');
        btn.disabled = false;
      }
    });
  };
  // 🔐 «نسيت كلمة المرور»: a 6-digit code by email, then a new password
  const forgot = (login0 = '') => {
    view.innerHTML = `<div class="auth-wrap"><div class="brand"><img class="brand-logo" src="/img/3goal-mark-64.png" alt="" width="44" height="44"><div><div class="brand-name">3Goal</div></div></div>
      <div class="card stack"><h2 style="margin:0">استرجاع الحساب</h2>
        <p class="small ink-2">اكتب اسم المستخدم أو الإيميل أو الجوال، ويوصلك كود من ٦ أرقام على إيميلك.</p>
        <form id="f1"><label class="field">اسم المستخدم أو الإيميل أو الجوال<input class="input en" id="login" value="${esc(login0)}" required></label>
          <button class="btn primary" id="send">أرسل الكود</button></form>
        <form id="f2" class="hidden"><p class="small">✉️ إذا كان للحساب إيميل، وصلك كود (شيّك على السبام بعد).</p>
          <label class="field">الكود<input class="input en" id="rcode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required></label>
          <label class="field">كلمة المرور الجديدة<input class="input en" id="npass" type="password" autocomplete="new-password" minlength="4" maxlength="7" required></label>
          <button class="btn primary" id="reset">غيّر كلمة المرور وادخل</button></form>
        <div class="alert bad hidden" id="ferr" role="alert"></div>
        <button type="button" class="link-btn" id="back" style="justify-self:start">↩ رجوع لتسجيل الدخول</button></div></div>`;
    const q = (s) => view.querySelector(s);
    const fail = (err) => { q('#ferr').textContent = err.message; q('#ferr').classList.remove('hidden'); };
    q('#back').addEventListener('click', draw);
    q('#f1').addEventListener('submit', async (e) => {
      e.preventDefault();
      q('#ferr').classList.add('hidden');
      q('#send').disabled = true;
      try { await api.forgotPassword(q('#login').value.trim()); q('#f2').classList.remove('hidden'); q('#rcode').focus(); } catch (err) { fail(err); }
      q('#send').disabled = false;
    });
    q('#f2').addEventListener('submit', async (e) => {
      e.preventDefault();
      q('#ferr').classList.add('hidden');
      try {
        await api.resetPassword({ login: q('#login').value.trim(), code: q('#rcode').value.trim(), password: q('#npass').value });
        if (/^\/(login|register)\/?$/.test(location.pathname)) history.replaceState(null, '', `/${location.hash}`);
        view.innerHTML = '';
        onDone();
      } catch (err) { fail(err); }
    });
  };
  draw();
}

/** Confirm the sign-up code from the email, then the account starts. */
function verifyScreen(view, email, onDone) {
  view.innerHTML = `<div class="card stack" style="max-width:420px;margin:24px auto">
    <h2 style="margin:0">أكّدي إيميلك</h2>
    <p class="small ink-2" style="margin:0">أرسلنا كود من ٦ أرقام على <b class="en-inline" dir="ltr">${esc(email)}</b>. اكتبه هنا (صالح ٣٠ دقيقة).</p>
    <input class="input en" id="vcode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" style="text-align:center;font-size:22px;letter-spacing:6px">
    <p class="small" id="verr" style="color:var(--bad, #c0392b);margin:0" hidden></p>
    <button class="btn primary" id="vgo">تأكيد وادخل</button>
  </div>`;
  view.querySelector('#vgo').addEventListener('click', async () => {
    const btn = view.querySelector('#vgo'); btn.disabled = true;
    try {
      await api.verifyEmail(email, view.querySelector('#vcode').value.trim());
      view.innerHTML = ''; onDone();
    } catch (err) {
      const e = view.querySelector('#verr'); e.textContent = err.message; e.hidden = false; btn.disabled = false;
    }
  });
}
