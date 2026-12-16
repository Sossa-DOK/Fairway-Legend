#!/usr/bin/env node
// Re-simulates a daily round from its replay data and prints the real score.
// This is what a server would run: the client's own score is never trusted.
// Usage: node web/tools/verify-replay.js replay.json
// replay.json is what the result screen's "Copy replay data" button gives:
//   { "day": 2, "physics": "web-5", "holes": [ { "slot": 1, "shots": [ {c,a,p,e,sx?,sy?}, ... ] }, ... ] }
const fs = require('fs');
const FL = require('../src/core.js');

const file = process.argv[2];
if (!file) { console.error('Usage: node web/tools/verify-replay.js replay.json'); process.exit(2); }
const r = JSON.parse(fs.readFileSync(file, 'utf8'));
if (r.physics !== FL.PHYS_VERSION) {
  console.error(`Physics version mismatch: replay is ${r.physics}, this build is ${FL.PHYS_VERSION}`);
  process.exit(1);
}
let total = 0, par = 0;
for (const hole of r.holes) {
  const st = FL.replayRound(r.day, hole.shots, hole.slot || 1);
  const h = FL.getHole(r.day, hole.slot || 1);
  if (!st.done) { console.error(`Day ${r.day} hole ${hole.slot}: round not finished`); process.exit(1); }
  console.log(`Day ${r.day} hole ${hole.slot || 1}: ${st.holed ? st.strokes : 'X'} (par ${h.par}, ${st.pen} penalty)`);
  total += st.strokes; par += h.par;
}
console.log(`Total ${total} (par ${par})`);
