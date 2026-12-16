'use strict';
// Hole numbers. Hole #1 is 15 Dec 2026 by each player's *local* date, so at any moment the
// "current" hole differs by time zone: from UTC-12 to UTC+14 it spans the UTC day -1 .. +1.
const FL = require('./core');

const DAY_MS = 86400000;
const LAUNCH_UTC = Date.UTC(2026, 11, 15);

function utcHoleNumber(nowMs) { return Math.floor((nowMs - LAUNCH_UTC) / DAY_MS) + 1; }

// Days a player somewhere on Earth could legitimately be playing right now.
function openDays(nowMs) { const d = utcHoleNumber(nowMs); return { min: d - 1, max: d + 1 }; }

// Monday of the week that holds day n (weeks run Monday to Sunday, matching DAY_PARS).
function weekStart(n) { const wd = FL.weekdayOf(n); return n - (wd === 0 ? 6 : wd - 1); }

function dayPar(n) { return FL.getHole(n, 1).par + FL.getHole(n, 2).par; }

module.exports = { DAY_MS, LAUNCH_UTC, utcHoleNumber, openDays, weekStart, dayPar };
