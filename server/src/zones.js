'use strict';
// IANA time zones (e.g. Pacific/Auckland), through the Intl data built into Node.
const fmt = new Map();
function formatter(zone) {
  let f = fmt.get(zone);
  if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }); fmt.set(zone, f); }
  return f;
}
// The zone's canonical name, or null if it isn't a real zone.
function canonZone(zone) {
  if (typeof zone !== 'string' || zone.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(zone)) return null;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone; } catch (e) { return null; }
}
// Minutes east of UTC in that zone at the moment ms (daylight saving included).
function zoneOffset(zone, ms) {
  const part = formatter(zone).formatToParts(new Date(ms)).find(p => p.type === 'timeZoneName').value; // "GMT+13:00" or "GMT"
  const m = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(part);
  if (!m || !m[1]) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
}
module.exports = { canonZone, zoneOffset };
