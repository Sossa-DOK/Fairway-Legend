'use strict';
// Re-simulates submitted rounds. Mirrors web/tools/verify-replay.js (the reference verifier),
// with strict input checks added because the input now comes from the internet.
// The client's own score is never trusted: only the shots are.
const FL = require('./core');

const CAP = FL.MAX_STROKES + 1; // an unfinished hole ("X") scores this, as in the game's spread

class VerifyError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, msg) => { throw new VerifyError(code, msg); };

const isInt = v => Number.isInteger(v);

function checkShot(s, where) {
  if (!s || typeof s !== 'object') fail('bad_shot', `${where}: shot must be an object`);
  const { c, a, p, e } = s;
  const sx = s.sx === undefined ? 0 : s.sx, sy = s.sy === undefined ? 0 : s.sy; // striking point, left out when 0
  if (!isInt(c) || c < 0 || c > FL.PUTTER) fail('bad_shot', `${where}: club out of range`);
  if (!isInt(a) || a < 0 || a > 1023) fail('bad_shot', `${where}: aim out of range`);
  const pMax = c === FL.PUTTER ? 1100 : 110;
  if (!isInt(p) || p < 0 || p > pMax) fail('bad_shot', `${where}: power out of range`);
  if (!isInt(e) || e < -100 || e > 100) fail('bad_shot', `${where}: accuracy out of range`);
  if (!isInt(sx) || sx < -FL.SPIN_MAX || sx > FL.SPIN_MAX) fail('bad_shot', `${where}: striking point out of range`);
  if (!isInt(sy) || sy < -FL.SPIN_MAX || sy > FL.SPIN_MAX) fail('bad_shot', `${where}: striking point out of range`);
  const out = { c, a, p, e };
  if (sx) out.sx = sx; if (sy) out.sy = sy;
  return out;
}

// Plays one hole from its shots. The shot list must end exactly when the hole ends.
function verifyHole(n, slot, shots, where) {
  if (!Array.isArray(shots) || shots.length === 0) fail('bad_hole', `${where}: no shots`);
  if (shots.length > FL.MAX_STROKES) fail('bad_hole', `${where}: too many shots`);
  const clean = shots.map((s, i) => checkShot(s, `${where} shot ${i + 1}`));
  const h = FL.getHole(n, slot), st = FL.newRound(h);
  for (let i = 0; i < clean.length; i++) {
    if (st.done) fail('extra_shots', `${where}: shots after the hole ended`);
    FL.applyShot(h, st, clean[i], false);
  }
  if (!st.done) fail('unfinished', `${where}: hole not finished`);
  return {
    n, slot, par: h.par, strokes: st.strokes, holed: st.holed, penalties: st.pen,
    score: st.holed ? st.strokes : CAP, shots: clean,
  };
}

function checkPhysics(physics) {
  if (physics !== FL.PHYS_VERSION) fail('physics_mismatch', `Replay physics is ${physics}, server runs ${FL.PHYS_VERSION}`);
}

// Daily round: { physics, holes: [{slot:1, shots}, {slot:2, shots}] } -> verified card
function verifyDaily(day, body) {
  checkPhysics(body && body.physics);
  const holes = body.holes;
  if (!Array.isArray(holes) || holes.length !== 2) fail('bad_round', 'A daily round has exactly two holes');
  const out = holes.map((hole, i) => {
    const slot = (hole && hole.slot) || i + 1;
    if (slot !== i + 1) fail('bad_round', 'Holes must be slot 1 then slot 2');
    return verifyHole(day, slot, hole.shots, `Hole ${slot}`);
  });
  return card(out);
}

// The Back 18: days start-8 .. start, two holes each, in order.
function back18List(start) { const l = []; for (let d = start - 8; d <= start; d++) l.push({ n: d, slot: 1 }, { n: d, slot: 2 }); return l; }

function verifyBack18(start, body) {
  checkPhysics(body && body.physics);
  const holes = body.holes, list = back18List(start);
  if (!Array.isArray(holes) || holes.length !== 18) fail('bad_round', 'The Back 18 has exactly 18 holes');
  const out = holes.map((hole, i) => {
    const want = list[i];
    if (!hole || (hole.n !== undefined && hole.n !== want.n) || (hole.slot !== undefined && hole.slot !== want.slot)) {
      fail('bad_round', `Hole ${i + 1} should be day ${want.n} slot ${want.slot}`);
    }
    return verifyHole(want.n, want.slot, hole.shots, `Hole ${i + 1}`);
  });
  return card(out);
}

function card(holes) {
  const total = holes.reduce((a, h) => a + h.score, 0), par = holes.reduce((a, h) => a + h.par, 0);
  return { holes, total, par, toPar: total - par };
}

// The old offline challenge code, FL18-<start>-<18 scores>-<name>, for players without the server.
function legacyCode(start, c, name) {
  return `FL18-${start}-${c.holes.map(h => h.holed ? h.strokes : 'X').join('.')}-${name}`;
}

module.exports = { VerifyError, verifyDaily, verifyBack18, verifyHole, back18List, legacyCode, CAP };
