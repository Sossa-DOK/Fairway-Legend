'use strict';
// Hole numbers. Hole #1 is 15 Dec 2026 by each player's *local* date: the new day starts at local
// midnight and the hard cut-off is the end of the player's local day. The client says its UTC offset;
// only offsets that exist (UTC-12 to UTC+14) are accepted. Pro players get PRO_EXTRA_MS more to finish.
const FL = require('./core');

const DAY_MS = 86400000;
const LAUNCH_UTC = Date.UTC(2026, 11, 15);

function utcHoleNumber(nowMs) { return Math.floor((nowMs - LAUNCH_UTC) / DAY_MS) + 1; }

const PRO_EXTRA_MS = 12 * 3600 * 1000;
const MIN_TZ = -12 * 60, MAX_TZ = 14 * 60; // minutes east of UTC
const MIN = 60000;
function isTz(tz) { return Number.isInteger(tz) && tz >= MIN_TZ && tz <= MAX_TZ && tz % 15 === 0; }
// Day number at UTC offset tz (minutes east of UTC; in a browser, -new Date().getTimezoneOffset()).
function localDay(nowMs, tz) { return utcHoleNumber(nowMs + tz * MIN); }
// The moment day n ends (local midnight) at offset tz.
function localDayEnd(n, tz) { return dayEndMs(n) - tz * MIN; }
// Latest day that has started somewhere (UTC+14), and the last day that has ended everywhere (UTC-12)
// including Pro extra time.
function newestDay(nowMs) { return localDay(nowMs, MAX_TZ); }
function closedForAll(n, nowMs) { return nowMs >= localDayEnd(n, MIN_TZ) + PRO_EXTRA_MS; }
function dayStartMs(n) { return LAUNCH_UTC + (n - 1) * DAY_MS; }
function dayEndMs(n) { return LAUNCH_UTC + n * DAY_MS; }

// Monday of the week that holds day n (weeks run Monday to Sunday, matching DAY_PARS).
function weekStart(n) { const wd = FL.weekdayOf(n); return n - (wd === 0 ? 6 : wd - 1); }

function dayPar(n) { return FL.getHole(n, 1).par + FL.getHole(n, 2).par; }

module.exports = { DAY_MS, LAUNCH_UTC, utcHoleNumber, dayStartMs, dayEndMs, PRO_EXTRA_MS, MIN_TZ, MAX_TZ, isTz, localDay, localDayEnd, newestDay, closedForAll, weekStart, dayPar };
