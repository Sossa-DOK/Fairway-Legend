#!/usr/bin/env node
// Prints a fingerprint of the generated holes, bot fields and a set of fixed shots.
// Run it under different Node versions (or paste core.js into a browser console and run the same
// function) and compare the output: any difference means the physics is not deterministic.
const FL = require('../src/core.js');
const crypto = require('crypto');
const hash = crypto.createHash('sha256');
for (let n = -10; n <= 40; n++) for (const slot of [1, 2]) {
  const h = FL.getHole(n, slot);
  hash.update(`${n}.${slot}|${h.reroll}|${h.par}|${h.len}|`);
  hash.update(Buffer.from(h.grid));
  hash.update(h.field.join(','));
  for (let c = 0; c <= FL.PUTTER; c++) {
    const r = FL.simShot(h, { x: h.tee.x, y: h.tee.y }, FL.T.TEE, { c, a: (n * 37 + c * 11) & 1023, p: c === FL.PUTTER ? 900 : 97, e: (c * 23 % 61) - 30 }, false);
    hash.update(`${r.x},${r.y},${r.out}|`);
  }
}
console.log(FL.PHYS_VERSION, hash.digest('hex'));
