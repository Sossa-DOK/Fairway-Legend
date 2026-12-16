'use strict';
// A software passkey for tests: makes the same JSON a browser's navigator.credentials.create/get
// would hand the game, signed with a real P-256 key.
const crypto = require('crypto');

function cbor(v) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([major << 5 | n]);
    if (n < 256) return Buffer.from([major << 5 | 24, n]);
    if (n < 65536) { const b = Buffer.alloc(3); b[0] = major << 5 | 25; b.writeUInt16BE(n, 1); return b; }
    const b = Buffer.alloc(5); b[0] = major << 5 | 26; b.writeUInt32BE(n, 1); return b;
  };
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  throw new Error('cbor: unsupported');
}
const b64u = b => Buffer.from(b).toString('base64url');
const sha = b => crypto.createHash('sha256').update(b).digest();

function makeAuthenticator({ rpId, origin }) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(16);
  let count = 0, userHandle = null;
  const authData = (flags, extra = Buffer.alloc(0)) => {
    const c = Buffer.alloc(4); c.writeUInt32BE(count);
    return Buffer.concat([sha(rpId), Buffer.from([flags]), c, extra]);
  };
  return {
    id: b64u(credId),
    useCounter() { count = 1; },
    create(publicKeyOpts, o = {}) {
      userHandle = publicKeyOpts.user.id;
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
      const ad = authData(0x45, Buffer.concat([Buffer.alloc(16), len, credId, cose]));
      const cd = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: publicKeyOpts.challenge, origin: o.origin || origin }));
      return { id: b64u(credId), rawId: b64u(credId), type: 'public-key', transports: ['internal'],
        response: { clientDataJSON: b64u(cd), attestationObject: b64u(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', ad]]))) } };
    },
    get(publicKeyOpts, o = {}) {
      if (count) count++;
      const ad = authData(0x05);
      const cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: publicKeyOpts.challenge, origin: o.origin || origin }));
      const sig = crypto.sign('sha256', Buffer.concat([ad, sha(cd)]), privateKey);
      return { id: b64u(credId), rawId: b64u(credId), type: 'public-key',
        response: { clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(o.badSig ? Buffer.from(sig).fill(1, 10, 12) : sig), userHandle } };
    },
  };
}
module.exports = { makeAuthenticator, cbor };
