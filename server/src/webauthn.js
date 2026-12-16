'use strict';
// Passkeys (WebAuthn) with no dependencies: a small CBOR reader, COSE keys to Node KeyObjects,
// and the registration and sign-in checks from the WebAuthn spec (sections 7.1 and 7.2).
// Attestation is not checked ("none"): the server needs a working key, not proof of its maker.
const crypto = require('crypto');

class WebAuthnError extends Error { constructor(msg) { super(msg); this.code = 'bad_passkey'; } }
const fail = msg => { throw new WebAuthnError(msg); };

const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = s => { if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(s)) fail('expected base64url'); return Buffer.from(s, 'base64url'); };
const sha256 = b => crypto.createHash('sha256').update(b).digest();

// ---------- CBOR (RFC 8949), the subset authenticators use ----------
function cborDecode(buf, pos = 0, depth = 0) {
  if (depth > 16) fail('CBOR too deep');
  const need = n => { if (pos + n > buf.length) fail('CBOR truncated'); };
  need(1);
  const ib = buf[pos++], major = ib >> 5, info = ib & 31;
  let len;
  if (info < 24) len = info;
  else if (info === 24) { need(1); len = buf[pos]; pos += 1; }
  else if (info === 25) { need(2); len = buf.readUInt16BE(pos); pos += 2; }
  else if (info === 26) { need(4); len = buf.readUInt32BE(pos); pos += 4; }
  else if (info === 27) { need(8); const v = buf.readBigUInt64BE(pos); pos += 8; if (v > BigInt(Number.MAX_SAFE_INTEGER)) fail('CBOR int too big'); len = Number(v); }
  else fail('CBOR indefinite lengths are not supported');
  switch (major) {
    case 0: return { v: len, pos };
    case 1: return { v: -1 - len, pos };
    case 2: need(len); return { v: buf.subarray(pos, pos + len), pos: pos + len };
    case 3: need(len); return { v: buf.subarray(pos, pos + len).toString('utf8'), pos: pos + len };
    case 4: { const a = []; for (let i = 0; i < len; i++) { const r = cborDecode(buf, pos, depth + 1); a.push(r.v); pos = r.pos; } return { v: a, pos }; }
    case 5: { const m = new Map(); for (let i = 0; i < len; i++) { const k = cborDecode(buf, pos, depth + 1); const v = cborDecode(buf, k.pos, depth + 1); m.set(k.v, v.v); pos = v.pos; } return { v: m, pos }; }
    case 7: if (info === 20) return { v: false, pos }; if (info === 21) return { v: true, pos }; if (info === 22) return { v: null, pos }; break;
  }
  return fail('CBOR type not supported');
}

// COSE_Key -> { key: KeyObject, alg }
function coseToKey(m) {
  if (!(m instanceof Map)) fail('bad public key');
  const kty = m.get(1), alg = m.get(3);
  try {
    if (kty === 2 && alg === -7 && m.get(-1) === 1) { // EC2, ES256, P-256
      const x = m.get(-2), y = m.get(-3);
      if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) fail('bad EC key');
      return { key: crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y) }, format: 'jwk' }), alg };
    }
    if (kty === 3 && alg === -257) { // RSA, RS256
      const n = m.get(-1), e = m.get(-2);
      if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e) || n.length < 256) fail('bad RSA key');
      return { key: crypto.createPublicKey({ key: { kty: 'RSA', n: b64u(n), e: b64u(e) }, format: 'jwk' }), alg };
    }
  } catch (e) { if (e instanceof WebAuthnError) throw e; fail('bad public key'); }
  return fail('Only ES256 and RS256 passkeys are supported');
}

function parseAuthData(ad, withCredential) {
  if (ad.length < 37) fail('authenticator data too short');
  const out = { rpIdHash: ad.subarray(0, 32), flags: ad[32], signCount: ad.readUInt32BE(33) };
  out.up = !!(out.flags & 0x01); out.uv = !!(out.flags & 0x04); out.at = !!(out.flags & 0x40);
  if (withCredential) {
    if (!out.at || ad.length < 55) fail('no credential in authenticator data');
    const idLen = ad.readUInt16BE(53);
    if (ad.length < 55 + idLen) fail('authenticator data truncated');
    out.credId = ad.subarray(55, 55 + idLen);
    out.cose = cborDecode(ad, 55 + idLen).v;
  }
  return out;
}

function checkClientData(b64, type, challenge, origins) {
  let cd;
  try { cd = JSON.parse(fromB64u(b64).toString('utf8')); } catch (e) { fail('bad clientDataJSON'); }
  if (!cd || cd.type !== type) fail('wrong ceremony type');
  if (typeof cd.challenge !== 'string' || cd.challenge.replace(/=+$/, '') !== challenge) fail('challenge does not match');
  if (!origins.includes(cd.origin)) fail('origin not allowed: ' + String(cd.origin).slice(0, 80));
  return fromB64u(b64);
}
function checkRp(auth, rpId) {
  if (!crypto.timingSafeEqual(auth.rpIdHash, sha256(rpId))) fail('passkey is for another site');
  if (!auth.up) fail('user presence flag not set');
}

// cred is the JSON form of a PublicKeyCredential from navigator.credentials.create
function verifyRegistration(cred, { challenge, rpId, origins }) {
  if (!cred || typeof cred !== 'object' || !cred.response) fail('send the credential');
  checkClientData(cred.response.clientDataJSON, 'webauthn.create', challenge, origins);
  const att = cborDecode(fromB64u(cred.response.attestationObject)).v;
  if (!(att instanceof Map) || !Buffer.isBuffer(att.get('authData'))) fail('bad attestationObject');
  const auth = parseAuthData(att.get('authData'), true);
  checkRp(auth, rpId);
  const id = b64u(auth.credId);
  if (cred.id !== undefined && cred.id !== id) fail('credential id does not match');
  const { key, alg } = coseToKey(auth.cose);
  return { id, publicKey: key.export({ type: 'spki', format: 'der' }), alg, signCount: auth.signCount, uv: auth.uv };
}

// cred is the JSON form of a PublicKeyCredential from navigator.credentials.get; stored is the passkeys row
function verifyAssertion(cred, stored, { challenge, rpId, origins }) {
  if (!cred || typeof cred !== 'object' || !cred.response) fail('send the credential');
  const cdj = checkClientData(cred.response.clientDataJSON, 'webauthn.get', challenge, origins);
  const ad = fromB64u(cred.response.authenticatorData);
  const auth = parseAuthData(ad, false);
  checkRp(auth, rpId);
  const key = crypto.createPublicKey({ key: Buffer.from(stored.public_key), format: 'der', type: 'spki' });
  const data = Buffer.concat([ad, sha256(cdj)]);
  const sig = fromB64u(cred.response.signature);
  let ok = false;
  try { ok = crypto.verify('sha256', data, stored.alg === -7 ? { key, dsaEncoding: 'der' } : key, sig); } catch (e) { ok = false; }
  if (!ok) fail('signature does not verify');
  // A counter that doesn't move forward means a cloned key (most synced passkeys always send 0).
  if ((auth.signCount || stored.sign_count) && auth.signCount <= stored.sign_count) fail('passkey counter went backwards');
  return { signCount: auth.signCount, uv: auth.uv };
}

module.exports = { WebAuthnError, cborDecode, verifyRegistration, verifyAssertion, b64u, fromB64u };
