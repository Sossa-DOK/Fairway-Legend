// ---------- player accounts (server/API.md, "Accounts") ----------
// Only used when a server is set. A guest plays without signing in; an email code or link, a
// password or a passkey turns that guest into an account, or signs this device in to one.
// ui.js calls makeAccount() with the bits of the game it needs.
function makeAccount(x) {
  const { api, save, persist, S, NET, $, esc, toast, AU } = x;
  const st = { view: 'signin', email: '', msg: '', purpose: 'login', acct: null, sessions: null, delArmed: false, back: 'settings' };
  const pkOK = () => !!(NET.health && NET.health.accounts && NET.health.accounts.passkeys && window.PublicKeyCredential && navigator.credentials);
  const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } };
  const when = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const say = (m, err) => { st.msg = m; const el = $('acc-msg'); if (el) { el.textContent = m; el.classList.toggle('bad', !!err); } if (err) AU.play('error'); };
  const val = id => { const el = $(id); return el ? el.value.trim() : ''; };

  // base64url <-> bytes, for passkeys
  const b2u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const u2b = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

  function signedIn(r, note) {
    Object.assign(save.net, { playerId: r.playerId, token: r.token, name: r.name, email: r.account ? r.account.email : save.net.email, guest: false });
    if (r.name) save.name = r.name;
    persist();
    NET.status = 'Online as ' + (r.name || 'Golfer');
    st.acct = r.account || null; st.sessions = null; st.view = 'manage';
    if (r.account && x.onAccount) x.onAccount(r.account);
    st.msg = note || (r.created ? 'Account made. You\'re signed in.' : r.upgraded ? 'Account made. Your rounds came with you.' : 'Signed in.') +
      (r.guestLeftBehind ? ' Rounds played as a guest on this device stay with that guest.' : '');
    AU.play('select');
  }
  // Called by netInit when the page was opened from the link in a sign-in email (?login=…).
  async function linkLogin() {
    const u = new URL(location.href), tok = u.searchParams.get('login');
    if (!tok) return;
    u.searchParams.delete('login'); history.replaceState(null, '', u.toString());
    try { const r = await api('POST', '/v1/auth/email/verify', { token: tok }); if (r.changed) toast('Email changed to ' + r.email, 2600); else { signedIn(r); toast('Signed in as ' + (r.account && r.account.email || r.name), 2600); } }
    catch (e) { toast('That sign-in link has expired or was already used. Ask for a new one in Settings.', 3200); }
  }
  // After connecting: learn whether this device is a guest or an account (older servers lack /v1/account).
  async function refresh() {
    try { const a = await api('GET', '/v1/account'); st.acct = a; Object.assign(save.net, { email: a.email, guest: a.guest, name: a.name }); persist(); if (x.onAccount) x.onAccount(a); } catch (e) {}
  }

  function section() {
    if (!NET.on) return `<h2>Account</h2><p class="note">Accounts need the online server${S.server ? ', which isn\'t answering' : ''}. You can play without one.</p>`;
    return save.net.email
      ? `<h2>Account</h2><p class="note">Signed in as <b>${esc(save.net.email)}</b>.</p><button data-act="acc-open">Manage account</button>`
      : `<h2>Account</h2><p class="note">You're playing as a guest. Make a free account to keep your streak, rounds and Pro on every device.</p><button data-act="acc-open">Sign in or make an account</button>`;
  }

  function screen() {
    const h = [`<div class="card acc">`, `<button class="back" data-act="acc-close">◀ Back</button>`];
    if (st.view === 'signin') {
      h.push(`<h1>Sign in</h1>
        <p class="note">New here? The same steps make your account. We email you a 6-digit code: no password needed.</p>
        <label class="fld">Email <input id="acc-email" type="email" autocomplete="email" inputmode="email" spellcheck="false" value="${esc(st.email)}" autofocus></label>
        <label class="fld">Password <small>(optional)</small> <input id="acc-pw" type="password" autocomplete="current-password" minlength="8"></label>
        <button class="big" data-act="acc-send">Email me a code</button>
        <button data-act="acc-pwlogin">Sign in with my password</button>
        ${pkOK() ? '<button data-act="acc-pk">Sign in with a passkey</button>' : ''}
        <p class="note dim">A password typed here is set on a new account once you enter the code.</p>`);
    } else if (st.view === 'code') {
      h.push(`<h1>Check your email</h1>
        <p class="note">We sent a code to <b>${esc(st.email)}</b>. Type it here, or open the link in the email on this device. It works for 15 minutes.</p>
        <label class="fld">Code <input id="acc-code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" pattern="[0-9 ]*" autofocus></label>
        <button class="big" data-act="acc-verify">${st.purpose === 'change' ? 'Change my email' : 'Sign in'}</button>
        <button data-act="acc-resend">Send a new code</button>
        <button data-act="acc-signin">Use another email</button>`);
    } else {
      const a = st.acct;
      if (!a) h.push(`<h1>Your account</h1><p class="note">Loading…</p>`);
      else {
        const dz = deviceZone(), tzLocked = a.tz && a.tzChangeableAt && Date.now() < a.tzChangeableAt;
        const checkout = NET.health && NET.health.accounts && NET.health.accounts.checkout;
        h.push(`<h1>Your account</h1>
          <p class="note">${esc(a.email || 'Guest')}</p>
          <h2>Name</h2>
          <label class="fld">Shown on leaderboards <input id="acc-name" maxlength="12" value="${esc(a.name)}" autocomplete="nickname" spellcheck="false"></label>
          <button data-act="acc-name">Save name</button>
          <h2>Time zone</h2>
          <p class="note">${a.tz ? `Your day's holes follow <b>${esc(a.tz)}</b>. ${tzLocked ? `It can change again on ${when(a.tzChangeableAt)}.` : 'It can change once a week.'}` : `Not set yet. Your first ranked round sets it from this device${dz ? ` (${esc(dz)})` : ''}. After that it can change once a week.`}</p>
          ${dz && dz !== a.tz && !tzLocked ? `<button data-act="acc-tz">${a.tz ? 'Change to' : 'Set to'} ${esc(dz)}</button>` : ''}
          <h2>Pro</h2>
          <p class="note">${a.pro ? 'You have Pro: the Back 18, 12 extra hours to finish, and the character creator.' : 'Pro unlocks the Back 18, 12 extra hours to finish a round, and the character creator.'}</p>
          ${!a.pro && checkout ? '<button data-act="acc-buy">Get Pro</button>' : ''}
          <h2>Signing in</h2>
          <label class="fld">${a.hasPassword ? 'New password' : 'Add a password'} <input id="acc-newpw" type="password" autocomplete="new-password" minlength="8"></label>
          ${a.hasPassword ? '<label class="fld">Current password <small>(not needed for 15 minutes after an email code)</small> <input id="acc-curpw" type="password" autocomplete="current-password"></label>' : ''}
          <button data-act="acc-setpw">${a.hasPassword ? 'Change password' : 'Set password'}</button>
          ${pkOK() ? `<p class="note">${a.passkeys ? `${a.passkeys} passkey${a.passkeys > 1 ? 's' : ''} saved.` : 'A passkey signs you in with your fingerprint, face or screen lock.'}</p><button data-act="acc-pkadd">Add a passkey</button>` : ''}
          <label class="fld">Change email <input id="acc-newemail" type="email" autocomplete="email" spellcheck="false"></label>
          <button data-act="acc-email">Send a code to the new address</button>
          <h2>Devices</h2>
          ${st.sessions ? `<ul class="hist ses">${st.sessions.map(x => `<li><span>${esc(x.label || 'Browser')}${x.current ? ' <b>(this one)</b>' : ''}<small> · ${esc(x.method)} · last seen ${when(x.lastSeenAt)}</small></span>${x.current ? '' : `<button data-act="acc-ses:${esc(x.id)}">Sign out</button>`}</li>`).join('')}</ul>` : '<button data-act="acc-ses">Show signed-in devices</button>'}
          <button data-act="acc-out">Sign out on this device</button>
          <button data-act="acc-outall">Sign out everywhere</button>
          <h2>Your data</h2>
          <button data-act="acc-export">Download my data</button>
          <button data-act="acc-del" class="${st.delArmed ? 'danger' : ''}">${st.delArmed ? 'Tap again: delete my account and rounds for good' : 'Delete my account'}</button>`);
      }
    }
    h.push(`<p class="note" role="status" id="acc-msg">${esc(st.msg)}</p></div>`);
    x.showOverlay(h.join(''), 'account');
  }
  function open(view) {
    st.view = view || (save.net.email ? 'manage' : 'signin'); st.delArmed = false;
    if (st.view === 'manage' && !st.acct) refresh().then(() => { if (x.screen() === 'account') screen(); });
    screen();
  }

  async function run(fn, b) {
    if (b) b.disabled = true;
    try { await fn(); } catch (e) {
      if (e.code === 'reauth_required') { st.view = 'signin'; st.email = save.net.email || ''; screen(); say('For your safety, sign in again first (an email code or your password), then try once more.', true); }
      else say(e.status === 429 ? 'Too many tries. Wait a while and try again.' : e.name === 'AbortError' ? 'The server did not answer.' : (e.message || 'Something went wrong'), true);
    } finally { if (b && document.body.contains(b)) b.disabled = false; }
  }

  async function passkeyLogin() {
    const o = await api('POST', '/v1/auth/passkey/options', {}), pk = o.publicKey;
    const c = await navigator.credentials.get({ publicKey: { ...pk, challenge: u2b(pk.challenge), allowCredentials: [] } });
    const r = c.response;
    signedIn(await api('POST', '/v1/auth/passkey/login', { challengeId: o.challengeId, credential: { id: c.id, rawId: b2u(c.rawId), type: c.type,
      response: { clientDataJSON: b2u(r.clientDataJSON), authenticatorData: b2u(r.authenticatorData), signature: b2u(r.signature), userHandle: r.userHandle ? b2u(r.userHandle) : null } } }));
  }
  async function passkeyAdd() {
    const o = await api('POST', '/v1/auth/passkey/options', { kind: 'register' }), pk = o.publicKey;
    const c = await navigator.credentials.create({ publicKey: { ...pk, challenge: u2b(pk.challenge), user: { ...pk.user, id: u2b(pk.user.id) }, excludeCredentials: pk.excludeCredentials.map(k => ({ ...k, id: u2b(k.id) })) } });
    const r = c.response;
    const out = await api('POST', '/v1/auth/passkey/register', { challengeId: o.challengeId, name: /Android|iPhone|iPad/.test(navigator.userAgent) ? 'Phone' : 'Computer',
      credential: { id: c.id, rawId: b2u(c.rawId), type: c.type, transports: r.getTransports ? r.getTransports() : [], response: { clientDataJSON: b2u(r.clientDataJSON), attestationObject: b2u(r.attestationObject) } } });
    st.acct = out.account; st.msg = 'Passkey saved. Next time, sign in with it.'; screen();
  }
  async function signOut(all) {
    try { await api('POST', all ? '/v1/auth/logout-all' : '/v1/auth/logout'); } catch (e) {}
    save.net = { server: S.server }; persist(); st.acct = null; st.sessions = null; st.view = 'signin';
    st.msg = all ? 'Signed out on every device.' : 'Signed out. You\'re a guest on this device now.';
    await x.netInit(); screen();
  }

  function act(a, b) {
    AU.play('blip');
    if (a === 'acc-open') return open();
    if (a === 'acc-close') return x.settingsScreen();
    if (a === 'acc-signin') { st.view = 'signin'; st.msg = ''; return screen(); }
    if (a === 'acc-send' || a === 'acc-resend') return run(async () => {
      if (a === 'acc-send') { st.email = val('acc-email'); st.purpose = 'login'; }
      if (st.purpose === 'change') await api('POST', '/v1/account/email', { email: st.email });
      else { const pw = $('acc-pw') ? $('acc-pw').value : ''; await api('POST', '/v1/auth/email/start', pw ? { email: st.email, password: pw } : { email: st.email }); }
      st.view = 'code'; st.msg = a === 'acc-resend' ? 'New code sent. Only the newest one works.' : ''; screen();
    }, b);
    if (a === 'acc-verify') return run(async () => {
      const r = await api('POST', '/v1/auth/email/verify', { email: st.email, code: val('acc-code').replace(/\D/g, '') });
      if (r.changed) { save.net.email = r.email; persist(); st.acct = null; st.view = 'manage'; st.msg = 'Email changed.'; open('manage'); }
      else { signedIn(r); screen(); }
    }, b);
    if (a === 'acc-pwlogin') return run(async () => { st.email = val('acc-email'); signedIn(await api('POST', '/v1/auth/password/login', { email: st.email, password: $('acc-pw').value })); screen(); }, b);
    if (a === 'acc-pk') return run(passkeyLogin, b).then(() => { if (st.view === 'manage') screen(); });
    if (a === 'acc-pkadd') return run(passkeyAdd, b);
    if (a === 'acc-name') return run(async () => { st.acct = await api('PATCH', '/v1/account', { name: val('acc-name') }); save.net.name = save.name = st.acct.name; persist(); NET.status = 'Online as ' + st.acct.name; st.msg = 'Name saved.'; screen(); }, b);
    if (a === 'acc-tz') return run(async () => { st.acct = await api('PATCH', '/v1/account', { tz: deviceZone() }); st.msg = 'Time zone changed.'; screen(); }, b);
    if (a === 'acc-setpw') return run(async () => {
      const body = { password: $('acc-newpw').value }; if ($('acc-curpw') && $('acc-curpw').value) body.currentPassword = $('acc-curpw').value;
      await api('POST', '/v1/account/password', body); st.acct = await api('GET', '/v1/account'); st.sessions = null; st.msg = 'Password saved. Other devices were signed out.'; screen();
    }, b);
    if (a === 'acc-email') return run(async () => { st.email = val('acc-newemail'); st.purpose = 'change'; await api('POST', '/v1/account/email', { email: st.email }); st.view = 'code'; st.msg = ''; screen(); }, b);
    if (a === 'acc-buy') return run(async () => { const r = await api('POST', '/v1/payments/checkout', { sku: 'pro' }); location.href = r.url; }, b);
    if (a === 'acc-ses') return run(async () => { st.sessions = (await api('GET', '/v1/account/sessions')).sessions; screen(); }, b);
    if (a.startsWith('acc-ses:')) return run(async () => { await api('DELETE', '/v1/account/sessions/' + encodeURIComponent(a.slice(8))); st.sessions = (await api('GET', '/v1/account/sessions')).sessions; st.msg = 'Signed out that device.'; screen(); }, b);
    if (a === 'acc-out') return run(() => signOut(false), b);
    if (a === 'acc-outall') return run(() => signOut(true), b);
    if (a === 'acc-export') return run(async () => {
      const data = await api('GET', '/v1/account/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const l = document.createElement('a'); l.href = url; l.download = 'fairway-legend-data.json'; document.body.appendChild(l); l.click(); l.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000); say('Downloaded.');
    }, b);
    if (a === 'acc-del') {
      if (!st.delArmed) { st.delArmed = true; st.msg = 'This removes your account, rounds and Pro from the server. Your stats in this browser stay.'; return screen(); }
      return run(async () => { await api('DELETE', '/v1/account', { confirm: 'DELETE' }); save.net = { server: S.server }; persist(); st.acct = null; st.view = 'signin'; st.delArmed = false; st.msg = 'Your account is deleted.'; await x.netInit(); screen(); }, b);
    }
  }

  return { section, act, open, linkLogin, refresh, headers: () => ({ 'X-FL-Zone': deviceZone() }) };
}
