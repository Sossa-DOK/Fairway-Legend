'use strict';
// Hole numbers. Hole #1 is 15 Dec 2026. Ranked days follow the UTC date with a hard cut-off:
// day n runs from 00:00 to 24:00 UTC. Pro players get PRO_EXTRA_MS more to finish a round they started.
const FL = require('./core');

const DAY_MS = 86400000;
const LAUNCH_UTC = Date.UTC(2026, 11, 15);

function utcHoleNumber(nowMs) { return Math.floor((nowMs - LAUNCH_UTC) / DAY_MS) + 1; }

const PRO_EXTRA_MS = 12 * 3600 * 1000;
function dayStartMs(n) { return LAUNCH_UTC + (n - 1) * DAY_MS; }
function dayEndMs(n) { return LAUNCH_UTC + n * DAY_MS; }

// Monday of the week that holds day n (weeks run Monday to Sunday, matching DAY_PARS).
function weekStart(n) { const wd = FL.weekdayOf(n); return n - (wd === 0 ? 6 : wd - 1); }

function dayPar(n) { return FL.getHole(n, 1).par + FL.getHole(n, 2).par; }

module.exports = { DAY_MS, LAUNCH_UTC, utcHoleNumber, dayStartMs, dayEndMs, PRO_EXTRA_MS, weekStart, dayPar };
