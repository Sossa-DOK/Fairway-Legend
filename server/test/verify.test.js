'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const FL = require('../src/core');
const { verifyDaily, verifyBack18, VerifyError, legacyCode } = require('../src/verify');
const { dailyRound, back18Round, giveUp } = require('./helpers');

const REF = path.join(__dirname, '..', '..', 'web', 'tools', 'verify-replay.js');

test('server verifier agrees with web/tools/verify-replay.js', () => {
  for (const day of [1, 2, 7, 10, 23]) {
    const round = dailyRound(day, day * 7);
    const file = path.join(os.tmpdir(), `fl-replay-${process.pid}-${day}.json`);
    fs.writeFileSync(file, JSON.stringify({ day, ...round }));
    const out = execFileSync(process.execPath, [REF, file], { encoding: 'utf8' });
    fs.unlinkSync(file);
    const c = verifyDaily(day, round);
    for (const h of c.holes) {
      const m = new RegExp(`Day ${day} hole ${h.slot}: (\\d+|X) \\(par (\\d+), (\\d+) penalty\\)`).exec(out);
      assert.ok(m, out);
      assert.strictEqual(m[1], h.holed ? String(h.strokes) : 'X');
      assert.strictEqual(Number(m[2]), h.par);
      assert.strictEqual(Number(m[3]), h.penalties);
    }
  }
});

test('the score comes from the shots, not from anything the client claims', () => {
  const r = dailyRound(5, 3);
  const honest = verifyDaily(5, r).total;
  const claimed = verifyDaily(5, { ...r, total: 2, holes: r.holes.map(h => ({ ...h, strokes: 1 })) }).total;
  assert.strictEqual(claimed, honest);
});

test('rejects bad replays', () => {
  const r = dailyRound(4, 9);
  const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof VerifyError, e); return e.code; } return 'accepted'; };
  assert.strictEqual(code(() => verifyDaily(4, { ...r, physics: 'web-1' })), 'physics_mismatch');
  assert.strictEqual(code(() => verifyDaily(4, { ...r, holes: [r.holes[0]] })), 'bad_round');
  assert.strictEqual(code(() => verifyDaily(4, { ...r, holes: [r.holes[1], r.holes[0]] })), 'bad_round');
  assert.strictEqual(code(() => verifyDaily(4, { ...r, holes: [{ slot: 1, shots: r.holes[0].shots.slice(0, 1) }, r.holes[1]] })), 'unfinished');
  const extra = [...r.holes[0].shots, { c: 8, a: 0, p: 10, e: 0 }];
  assert.strictEqual(code(() => verifyDaily(4, { ...r, holes: [{ slot: 1, shots: extra }, r.holes[1]] })), 'extra_shots');
  for (const bad of [{ c: 9, a: 0, p: 50, e: 0 }, { c: 2, a: 1024, p: 50, e: 0 }, { c: 2, a: 0, p: 111, e: 0 }, { c: 8, a: 0, p: 1101, e: 0 }, { c: 2, a: 0, p: 50, e: 101 }, { c: 2, a: 0, p: 50, e: 0, sx: 4 }, { c: 2, a: 0, p: 50, e: 0, sy: -4 }, { c: 2, a: 0, p: 50, e: 0, sx: 0.5 }, { c: 2, a: 0.5, p: 50, e: 0 }, { c: '2', a: 0, p: 50, e: 0 }, null]) {
    assert.strictEqual(code(() => verifyDaily(4, { ...r, holes: [{ slot: 1, shots: [bad] }, r.holes[1]] })), 'bad_shot', JSON.stringify(bad));
  }
  assert.strictEqual(code(() => verifyDaily(4, { ...r, holes: [{ slot: 1, shots: Array(11).fill({ c: 8, a: 0, p: 0, e: 0 }) }, r.holes[1]] })), 'bad_hole');
});

test('an unfinished hole scores X = 11', () => {
  const r = dailyRound(3, 1);
  const c = verifyDaily(3, { ...r, holes: [giveUp(3, 1), r.holes[1]] });
  assert.strictEqual(c.holes[0].holed, false);
  assert.strictEqual(c.holes[0].score, FL.MAX_STROKES + 1);
});

test('Back 18 verifies 18 holes in order and makes the old offline code', () => {
  const r = back18Round(12, 4);
  const c = verifyBack18(12, r);
  assert.strictEqual(c.holes.length, 18);
  assert.strictEqual(c.holes[0].n, 4);
  assert.strictEqual(c.holes[17].n, 12);
  assert.match(legacyCode(12, c, 'Dan'), /^FL18-12-(?:\d+|X)(?:\.(?:\d+|X)){17}-Dan$/);
  const swapped = r.holes.slice(); [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.throws(() => verifyBack18(12, { ...r, holes: swapped }), e => e.code === 'bad_round');
});

test('replays carry the striking point, and it changes the shot', () => {
  const rounds = [1, 2, 3, 4, 5, 6].map(d => dailyRound(d, d));
  const spun = rounds.flatMap(r => r.holes.flatMap(h => h.shots)).filter(s => s.sx || s.sy);
  assert.ok(spun.length > 5, 'test bot should shape some shots');
  const h = FL.getHole(3, 1), from = { x: h.tee.x, y: h.tee.y };
  const at = s => { const r = FL.simShot(h, from, FL.T.TEE, s, false); return r.x.toFixed(3) + ',' + r.y.toFixed(3); };
  const base = { c: 4, a: 0, p: 100, e: 0 };
  assert.notStrictEqual(at({ ...base, sx: 3 }), at(base));
  assert.notStrictEqual(at({ ...base, sy: -3 }), at(base));
  assert.strictEqual(at({ ...base, sx: 0, sy: 0 }), at(base)); // 0 and left out are the same shot
});

test('overpowering and mistiming cost accuracy and distance', () => {
  const g = new Proxy({}, { get: () => FL.T.FAIR });
  const h = { W: 4000, H: 4000, grid: g, wind: { x: 0, y: 0, mph: 0 }, slope: { x: 0, y: 0 }, pin: { x: -99, y: -99 } };
  const shot = (p, e) => FL.simShot(h, { x: 2000, y: 3900 }, FL.T.TEE, { c: 0, a: 0, p, e }, false);
  const straight = shot(100, 0), late = shot(100, 50), early = shot(100, -50), over = shot(110, 0), overLate = shot(110, 50);
  assert.strictEqual(straight.x, 2000);
  assert.ok(late.x - 2000 > 15 && late.dist < straight.dist - 15, 'a late snap slices right and goes shorter');
  assert.ok(2000 - early.x > 15, 'an early snap hooks left');
  assert.ok(over.x < 2000 - 10, 'a perfectly timed 110% swing still pulls left');
  assert.ok(overLate.x - 2000 > (late.x - 2000) * 1.5, 'past 100% a miss is bigger');
});
