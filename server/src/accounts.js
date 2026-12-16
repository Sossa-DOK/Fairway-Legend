'use strict';
// Accounts: guests that upgrade, email links and codes, passwords, passkeys, sessions, profile,
// time zone, entitlements (Pro), a placeholder payment webhook, export and deletion.
// See API.md, "Accounts".
const crypto = require('crypto');
const { canonZone } = require('./zones');
const wa = require('./webauthn');

const MIN = 60e3, DAY = 86400e3;
const CODE_TTL = 15 * MIN;         // magic link and 6-digit code
const CODE_TRIES = 5;              // wrong codes before a code is dead
const FRESH = 15 * MIN;            // a sign-in this recent may delete the account or reset a password
const TZ_LOCK = 7 * DAY;           // the stored time zone changes at most once a week
const CHALLENGE_TTL = 5 * MIN;     // passkey challenge
const FEATURES = ['back18', 'extra_time', 'character_creator']; // what the 'pro' entitlement unlocks
const SKUS = ['pro', ...FEATURES];
const EMAIL_RE = /^[^\s@"<>,;]{1,64}@[^\s@"<>,;]+\.[^\s@"<>,;]{2,}$/;

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// ---------- passwords: scrypt, stored as scrypt$N$r$p$salt$hash ----------
const SCRYPT = { N: 16384, r: 8, p: 1 };
const scrypt = (pw, salt, o) => new Promise((res, rej) => crypto.scrypt(pw, salt, 32, { N: o.N, r: o.r, p: o.p, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? rej(e) : res(k)));
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const k = await scrypt(pw, salt, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${k.toString('base64url')}`;
}
const DUMMY = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
async function verifyPassword(pw, stored) {
  // With no stored hash, still do the work, so the answer takes as long for unknown emails.
  const [, N, r, p, salt, hash] = String(stored || DUMMY).split('$');
  const k = await scrypt(String(pw), Buffer.from(salt, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) });
  return !!stored && crypto.timingSafeEqual(k, Buffer.from(hash, 'base64url'));
}

function registerAccounts(ctx) {
  const { route, s, store, cfg, HttpError, bad, auth, newSession, limit, cleanName, mailer, features, accountOut } = ctx;

  function cleanEmail(v) {
    const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
    if (e.length > 254 || !EMAIL_RE.test(e)) throw bad('bad_email', 'That doesn\'t look like an email address');
    return e;
  }
  function checkPassword(pw, email) {
    if (typeof pw !== 'string' || pw.length < 8) throw bad('weak_password', 'Passwords need at least 8 characters');
    if (pw.length > 200) throw bad('weak_password', 'Passwords can be at most 200 characters');
    if (email && pw.toLowerCase() === email) throw bad('weak_password', 'Don\'t use your email as your password');
    return pw;
  }
  const fresh = (p, now) => p.method !== 'guest' && now - p.session_created_at < FRESH;
  const needAccount = p => { if (!p.email) throw new HttpError(403, 'account_required', 'Sign in with an email first'); };
  const linkFor = token => { if (!cfg.appUrl) return null; const u = new URL(cfg.appUrl); u.searchParams.set('login', token); return u.toString(); };

  // ---------- email: magic link + 6-digit code ----------
  async function sendCode({ email, purpose, playerId, pending, name, kind }, now) {
    const id = crypto.randomUUID(), token = crypto.randomBytes(32).toString('base64url');
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    store.tx(() => {
      s.deleteCodesFor.run(email); // only the newest code works
      s.insertCode.run(id, email, purpose, playerId, sha256(token), sha256(email + ':' + code), pending, name, now, now + CODE_TTL);
    });
    const link = linkFor(token);
    const what = { signin: 'sign in to Fairway Legend', signup: 'finish making your Fairway Legend account', change: 'move your Fairway Legend account to this address' }[kind];
    const text = `Your code is ${code}\n\nType it into the game to ${what}.` + (link ? `\nOr open this link on the device you play on:\n${link}` : '') +
      `\n\nThe code works once, for 15 minutes. If you didn't ask for it, ignore this email: nothing changes.\n`;
    const html = `<p style="font-size:16px">Your code is</p><p style="font-size:32px;font-weight:bold;letter-spacing:4px">${code}</p>` +
      `<p>Type it into the game to ${what}.</p>` + (link ? `<p><a href="${link}">Or open this link on the device you play on</a></p>` : '') +
      `<p style="color:#666">The code works once, for 15 minutes. If you didn't ask for it, ignore this email: nothing changes.</p>`;
    try { await mailer.send({ to: email, subject: `${code} is your Fairway Legend code`, text, html }); }
    catch (e) { console.error('mail failed:', e.message); s.deleteCode.run(id); throw new HttpError(502, 'mail_failed', 'The email could not be sent. Try again in a minute'); }
  }

  ctx.route('POST', '/v1/auth/email/start', async ({ req, body, now, ip }) => {
    const email = cleanEmail(body.email);
    limit('mail-ip:' + ip, 'mailIp', now); limit('mail-to:' + email, 'mailTo', now);
    const me = auth(req, false);
    const existing = s.playerByEmail.get(email);
    let pending = null;
    if (body.password !== undefined && body.password !== '') { checkPassword(body.password, email); if (!existing) pending = await hashPassword(body.password); }
    const name = body.name !== undefined && body.name !== '' ? cleanName(body.name) : null;
    // A guest who asks for a new email's code becomes that account when the code is used.
    const guestId = !existing && me && !me.email ? me.id : null;
    await sendCode({ email, purpose: 'login', playerId: guestId, pending, name, kind: existing ? 'signin' : 'signup' }, now);
    // The same answer whether or not the address has an account.
    return [202, { sent: true, expiresIn: CODE_TTL / 1000 }];
  });

  function takeCode(body, now) {
    let c = null;
    if (body.token) c = s.codeByLink.get(sha256(String(body.token)));
    else {
      const email = cleanEmail(body.email), code = String(body.code || '').replace(/\D/g, '');
      c = s.latestCode.get(email);
      if (c && c.expires_at > now && c.attempts < CODE_TRIES && !safeEq(c.code_hash, sha256(email + ':' + code))) {
        s.codeAttempt.run(c.id); c = null;
      }
    }
    if (!c || c.expires_at <= now || c.attempts >= CODE_TRIES) throw new HttpError(400, 'bad_code', 'That code is wrong or has expired. Ask for a new one');
    s.deleteCode.run(c.id);
    return c;
  }

  route('POST', '/v1/auth/email/verify', async ({ req, body, now, ip }) => {
    limit('verify-ip:' + ip, 'verifyIp', now);
    const c = takeCode(body, now);
    if (c.purpose === 'change') {
      const p = s.player.get(c.player_id);
      if (!p || p.deleted_at) throw new HttpError(400, 'bad_code', 'That code is wrong or has expired');
      if (s.playerByEmail.get(c.email)) throw new HttpError(409, 'email_taken', 'Another account uses that address');
      const old = p.email;
      s.setEmail.run(c.email, now, p.id);
      if (old) mailer.send({ to: old, subject: 'Your Fairway Legend email was changed', text: `Your Fairway Legend account now uses ${c.email}. If that wasn't you, reply to this email.\n` }).catch(e => console.error('mail failed:', e.message));
      return { changed: true, email: c.email };
    }
    let created = false, upgraded = false;
    const pid = store.tx(() => {
      const acct = s.playerByEmail.get(c.email);
      if (acct) return acct.id;
      const g = c.player_id && s.player.get(c.player_id);
      if (g && !g.email && !g.deleted_at) { // the guest who asked becomes the account, keeping its rounds
        s.setEmail.run(c.email, now, g.id);
        if (c.pending_password) s.setPassword.run(c.pending_password, g.id);
        if (c.name) s.renamePlayer.run(c.name, g.id);
        upgraded = true; return g.id;
      }
      const id = crypto.randomUUID();
      s.insertAccount.run(id, c.name || 'Golfer', now, c.email, now, c.pending_password);
      created = true; return id;
    });
    const token = newSession(pid, 'email', req, now);
    const p = auth({ headers: { authorization: 'Bearer ' + token }, now }, true);
    const me = auth(req, false);
    // Signing in to an existing account from a guest leaves the guest's rounds where they were:
    // merging them would let anyone play each day on spare guests and keep the best round.
    return { token, playerId: pid, name: p.name, created, upgraded, guestLeftBehind: !!(me && !me.email && me.id !== pid), account: accountOut(p, now) };
  });

  // ---------- password ----------
  route('POST', '/v1/auth/password/login', async ({ req, body, now, ip }) => {
    const email = cleanEmail(body.email);
    limit('pw-ip:' + ip, 'pwIp', now); limit('pw-to:' + email, 'pwTo', now);
    const p = s.playerByEmail.get(email);
    const ok = await verifyPassword(typeof body.password === 'string' ? body.password.slice(0, 200) : '', p && p.password_hash);
    if (!p || !ok) throw new HttpError(401, 'bad_credentials', 'Wrong email or password');
    const token = newSession(p.id, 'password', req, now);
    return { token, playerId: p.id, name: p.name, account: accountOut(auth({ headers: { authorization: 'Bearer ' + token }, now }), now) };
  });

  route('POST', '/v1/account/password', async ({ req, body, now }) => {
    const p = auth(req); needAccount(p);
    checkPassword(body.password, p.email);
    if (p.password_hash && !fresh(p, now)) {
      if (!(await verifyPassword(typeof body.currentPassword === 'string' ? body.currentPassword : '', p.password_hash)))
        throw new HttpError(403, 'reauth_required', 'Send your current password, or sign in again with an email code first');
    }
    s.setPassword.run(await hashPassword(body.password), p.id);
    s.deleteOtherSessions.run(p.id, p.sid); // a new password signs out every other device
    return { ok: true };
  });
  route('DELETE', '/v1/account/password', ({ req }) => {
    const p = auth(req); needAccount(p);
    s.setPassword.run(null, p.id);
    return { ok: true };
  });

  // ---------- passkeys ----------
  function needPasskeys() { if (!cfg.webauthn) throw new HttpError(501, 'passkeys_off', 'Passkeys are not set up on this server'); }
  const waOpts = ch => ({ challenge: ch.challenge, rpId: cfg.webauthn.rpId, origins: cfg.webauthn.origins });
  function takeChallenge(id, kind, playerId, now) {
    const ch = typeof id === 'string' && s.challengeWA.get(id);
    if (!ch || ch.kind !== kind || ch.expires_at <= now || (playerId && ch.player_id !== playerId)) throw new HttpError(400, 'bad_challenge', 'Start again: the passkey request expired');
    s.deleteChallengeWA.run(ch.id);
    return ch;
  }
  route('POST', '/v1/auth/passkey/options', ({ req, body, now, ip }) => {
    needPasskeys(); limit('pk-ip:' + ip, 'passkeyIp', now);
    const id = crypto.randomUUID(), challenge = crypto.randomBytes(32).toString('base64url');
    if (body.kind === 'register') {
      const p = auth(req); needAccount(p);
      s.insertChallengeWA.run(id, challenge, 'register', p.id, now + CHALLENGE_TTL);
      return { challengeId: id, publicKey: {
        challenge, rp: { id: cfg.webauthn.rpId, name: cfg.webauthn.rpName },
        user: { id: Buffer.from(p.id).toString('base64url'), name: p.email, displayName: p.name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        timeout: CHALLENGE_TTL, attestation: 'none',
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
        excludeCredentials: s.passkeys.all(p.id).map(k => ({ type: 'public-key', id: k.id })),
      } };
    }
    s.insertChallengeWA.run(id, challenge, 'login', null, now + CHALLENGE_TTL);
    return { challengeId: id, publicKey: { challenge, rpId: cfg.webauthn.rpId, timeout: CHALLENGE_TTL, userVerification: 'preferred', allowCredentials: [] } };
  });
  route('POST', '/v1/auth/passkey/register', ({ req, body, now }) => {
    needPasskeys();
    const p = auth(req); needAccount(p);
    const ch = takeChallenge(body.challengeId, 'register', p.id, now);
    const k = wa.verifyRegistration(body.credential, waOpts(ch));
    if (s.passkey.get(k.id)) throw new HttpError(409, 'passkey_exists', 'That passkey is already registered');
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().replace(/[^\w .,'()-]/g, '').slice(0, 40) || 'Passkey' : 'Passkey';
    const tr = Array.isArray(body.credential.transports) ? body.credential.transports.filter(t => typeof t === 'string' && t.length < 20).slice(0, 6) : [];
    s.insertPasskey.run(k.id, p.id, k.publicKey, k.alg, k.signCount, JSON.stringify(tr), name, now);
    return [201, { passkey: { id: k.id, name, createdAt: now }, account: accountOut(p, now) }];
  });
  route('POST', '/v1/auth/passkey/login', ({ req, body, now, ip }) => {
    needPasskeys(); limit('pk-ip:' + ip, 'passkeyIp', now);
    const ch = takeChallenge(body.challengeId, 'login', null, now);
    const cred = body.credential;
    const pk = cred && typeof cred.id === 'string' && s.passkey.get(cred.id);
    if (!pk) throw new HttpError(401, 'bad_passkey', 'This passkey isn\'t registered here');
    const owner = s.player.get(pk.player_id);
    if (!owner || owner.deleted_at) throw new HttpError(401, 'bad_passkey', 'This passkey isn\'t registered here');
    if (cred.response && cred.response.userHandle && cred.response.userHandle !== Buffer.from(owner.id).toString('base64url')) throw new HttpError(401, 'bad_passkey', 'Passkey and account don\'t match');
    const r = wa.verifyAssertion(cred, pk, waOpts(ch));
    s.usePasskey.run(r.signCount, now, pk.id);
    const token = newSession(owner.id, 'passkey', req, now);
    return { token, playerId: owner.id, name: owner.name, account: accountOut(auth({ headers: { authorization: 'Bearer ' + token }, now }), now) };
  });
  route('GET', '/v1/account/passkeys', ({ req }) => ({ passkeys: s.passkeys.all(auth(req).id).map(passkeyOut) }));
  route('DELETE', '/v1/account/passkeys/:id', ({ req, params }) => {
    const p = auth(req);
    if (!s.deletePasskey.run(params.id, p.id).changes) throw new HttpError(404, 'not_found', 'No such passkey');
    return { ok: true };
  });

  // ---------- sessions ----------
  route('POST', '/v1/auth/logout', ({ req }) => { const p = auth(req); s.deleteSession.run(p.sid, p.id); return { ok: true }; });
  route('POST', '/v1/auth/logout-all', ({ req }) => { const p = auth(req); s.deleteSessions.run(p.id); return { ok: true }; });
  route('GET', '/v1/account/sessions', ({ req }) => {
    const p = auth(req);
    return { sessions: s.sessions.all(p.id).map(x => ({ id: x.id, method: x.method, label: x.label, createdAt: x.created_at, lastSeenAt: x.last_seen_at, expiresAt: x.expires_at, current: x.id === p.sid })) };
  });
  route('DELETE', '/v1/account/sessions/:id', ({ req, params }) => {
    const p = auth(req);
    if (!s.deleteSession.run(params.id, p.id).changes) throw new HttpError(404, 'not_found', 'No such session');
    return { ok: true };
  });

  // ---------- profile ----------
  route('GET', '/v1/account', ({ req, now }) => accountOut(auth(req), now));
  route('PATCH', '/v1/account', ({ req, body, now }) => {
    const p = auth(req);
    const name = body.name !== undefined ? cleanName(body.name) : null;
    let zone = null;
    if (body.tz !== undefined) {
      zone = canonZone(body.tz);
      if (!zone) throw bad('bad_tz', 'tz must be a time zone name such as Pacific/Auckland');
      if (zone === p.tz_name) zone = null;
      else if (p.tz_name && now < p.tz_set_at + TZ_LOCK)
        throw new HttpError(409, 'tz_locked', 'Your time zone can change once a week', { tzChangeableAt: p.tz_set_at + TZ_LOCK });
    }
    if (name) s.renamePlayer.run(name, p.id);
    if (zone) s.setTz.run(zone, now, p.id);
    return accountOut(auth(req), now);
  });
  route('POST', '/v1/account/email', async ({ req, body, now, ip }) => {
    const p = auth(req); needAccount(p);
    const email = cleanEmail(body.email);
    limit('mail-ip:' + ip, 'mailIp', now); limit('mail-to:' + email, 'mailTo', now);
    if (email === p.email) throw bad('same_email', 'That is already your address');
    if (s.playerByEmail.get(email)) throw new HttpError(409, 'email_taken', 'Another account uses that address');
    await sendCode({ email, purpose: 'change', playerId: p.id, pending: null, name: null, kind: 'change' }, now);
    return [202, { sent: true, expiresIn: CODE_TTL / 1000 }];
  });

  // ---------- export and deletion ----------
  route('GET', '/v1/account/export', ({ req, now }) => {
    const p = auth(req);
    const parse = r => ({ ...r, scores: JSON.parse(r.scores), replay: JSON.parse(r.replay) });
    const out = {
      exportedAt: new Date(now).toISOString(),
      account: accountOut(p, now),
      sessions: s.sessions.all(p.id),
      passkeys: s.passkeys.all(p.id).map(passkeyOut),
      entitlements: s.entitlements.all(p.id).map(e => ({ key: e.key, source: e.source, ref: e.ref, grantedAt: e.granted_at, expiresAt: e.expires_at, revokedAt: e.revoked_at })),
      payments: s.paymentEvents.all(p.id),
      dailyTickets: s.myTickets.all(p.id),
      dailyRounds: s.myRounds.all(p.id).map(parse),
      back18Rounds: s.myBack18.all(p.id).map(parse),
      back18ChallengesCreated: s.myChallenges.all(p.id),
    };
    return [200, out, { 'Content-Disposition': `attachment; filename="fairway-legend-${p.id.slice(0, 8)}.json"` }];
  });
  route('DELETE', '/v1/account', ({ req, body, now }) => {
    const p = auth(req);
    if (body.confirm !== 'DELETE') throw bad('confirm_required', 'Send {"confirm": "DELETE"}');
    if (p.email && !fresh(p, now)) throw new HttpError(403, 'reauth_required', 'Sign in again, then delete within 15 minutes');
    store.tx(() => {
      s.wipePlayer.run(p.id); s.wipeCodes.run(p.id);
      if (p.email) s.deleteCodesFor.run(p.email);
      s.tombstone.run(now, p.id);
    });
    return { deleted: true };
  });

  // ---------- Pro: checkout link and payment webhook (placeholder) ----------
  route('POST', '/v1/payments/checkout', ({ req, body, now }) => {
    const p = auth(req); needAccount(p);
    const sku = body.sku === undefined ? 'pro' : body.sku;
    if (!SKUS.includes(sku)) throw bad('bad_sku', 'Unknown product');
    const owned = sku === 'pro' ? s.activeEntitlements.all(p.id, now).some(e => e.key === 'pro') : features(p, now).has(sku);
    if (owned) throw new HttpError(409, 'already_owned', 'You already have this');
    if (!cfg.checkoutUrl) throw new HttpError(501, 'payments_not_configured', 'Buying Pro isn\'t open yet');
    // e.g. a Stripe Payment Link: it hands client_reference_id back in its checkout.session.completed event
    const u = new URL(cfg.checkoutUrl);
    u.searchParams.set('client_reference_id', p.id); u.searchParams.set('prefilled_email', p.email);
    return { url: u.toString() };
  });
  route('POST', '/v1/payments/webhook', ({ req, body, raw, now }) => {
    if (!cfg.paymentWebhookSecret) throw new HttpError(503, 'payments_off', 'Payments are not set up');
    // X-FL-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
    const sig = Object.fromEntries(String(req.headers['x-fl-signature'] || '').split(',').map(kv => kv.trim().split('=')));
    const t = Number(sig.t);
    const want = crypto.createHmac('sha256', cfg.paymentWebhookSecret).update(`${sig.t}.${raw}`).digest('hex');
    if (!Number.isInteger(t) || Math.abs(now / 1000 - t) > 300 || !sig.v1 || !safeEq(sig.v1, want)) throw new HttpError(401, 'bad_signature', 'Signature missing, wrong or too old');
    const { id, type, playerId, sku, ref } = body;
    if (typeof id !== 'string' || !id || id.length > 200) throw bad('bad_event', 'id is required');
    if (type !== 'entitlement.granted' && type !== 'entitlement.revoked') throw bad('bad_event', 'type must be entitlement.granted or entitlement.revoked');
    if (!SKUS.includes(sku)) throw bad('bad_event', 'Unknown sku');
    if (ref !== undefined && (typeof ref !== 'string' || ref.length > 200)) throw bad('bad_event', 'ref must be a string');
    if (s.paymentEvent.get(id)) return { ok: true, duplicate: true }; // providers retry; each event counts once
    const p = typeof playerId === 'string' && s.player.get(playerId);
    if (!p) throw new HttpError(404, 'no_player', 'No such player'); // not recorded, so a retry after a fix works
    store.tx(() => {
      s.insertPaymentEvent.run(id, type, p.id, sku, ref || null, now, raw.slice(0, 8000));
      if (p.deleted_at) return; // kept as a record, but a deleted account gets nothing
      if (type === 'entitlement.granted') s.grant.run(p.id, sku, 'payment', ref || id, now, null);
      else if (ref) s.revokeRef.run(now, p.id, ref);
      else s.revokeKey.run(now, p.id, sku);
    });
    return { ok: true };
  });

  function passkeyOut(k) { return { id: k.id, name: k.name, transports: JSON.parse(k.transports), createdAt: k.created_at, lastUsedAt: k.last_used_at }; }
}

module.exports = { registerAccounts, hashPassword, verifyPassword, FEATURES, SKUS, TZ_LOCK, FRESH };
