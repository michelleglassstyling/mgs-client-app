// Reads Michelle's "Days off" Google Calendar through its secret iCal address
// (DAYS_OFF_CALENDAR_URL) and turns every event on it into days off.
// Read-only. Refreshed every 30 minutes; if a refresh fails, the last good copy is kept.
const R = require('./rules');

const REFRESH_MS = 30 * 60 * 1000;
const state = { days: new Map(), fetchedAt: null, error: null };

function unfold(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
}

function unescapeText(v) {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

// Local date and time in the app's time zone for a UTC moment.
function localParts(date, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, midnight: p.hour === '00' && p.minute === '00' };
}

// Value of a DTSTART or DTEND line -> { day, midnight, allDay }
function parseWhen(params, value, tz) {
  const v = value.trim();
  const d = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
  if (/VALUE=DATE(;|$)/i.test(params) || /^\d{8}$/.test(v)) return { day: d, midnight: true, allDay: true };
  const time = v.slice(9, 15);
  if (v.endsWith('Z')) {
    const utc = new Date(Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +time.slice(0, 2), +time.slice(2, 4), +time.slice(4, 6)));
    return { ...localParts(utc, tz), allDay: false };
  }
  return { day: d, midnight: time.startsWith('0000'), allDay: false };
}

// Every day an iCal feed's events cover, as [{ day, note }].
function parseIcsDays(text, tz = 'America/New_York') {
  const out = [];
  const blocks = unfold(text).split('BEGIN:VEVENT').slice(1);
  for (const block of blocks) {
    const body = block.split('END:VEVENT')[0];
    const fields = {};
    for (const line of body.split('\n')) {
      const m = line.match(/^([A-Z-]+)((?:;[^:]*)?):(.*)$/);
      if (m && !(m[1] in fields)) fields[m[1]] = { params: m[2], value: m[3] };
    }
    if (!fields.DTSTART) continue;
    if (fields.STATUS && /CANCELLED/i.test(fields.STATUS.value)) continue;
    const start = parseWhen(fields.DTSTART.params, fields.DTSTART.value, tz);
    if (!R.isValidDate(start.day)) continue;
    let last = start.day;
    if (fields.DTEND) {
      const end = parseWhen(fields.DTEND.params, fields.DTEND.value, tz);
      if (R.isValidDate(end.day)) last = end.midnight && end.day > start.day ? R.addDays(end.day, -1) : end.day;
    } else if (start.allDay) {
      last = start.day;
    }
    if (R.daysBetween(start.day, last) > 366) last = R.addDays(start.day, 366);
    const note = fields.SUMMARY ? unescapeText(fields.SUMMARY.value) : '';
    for (let d = start.day; d <= last; d = R.addDays(d, 1)) out.push({ day: d, note });
  }
  return out;
}

async function refresh() {
  const url = process.env.DAYS_OFF_CALENDAR_URL;
  if (!url) return;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Google answered ${res.status}`);
    const text = await res.text();
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error('That address is not a calendar feed');
    const days = new Map();
    for (const { day, note } of parseIcsDays(text, process.env.APP_TIMEZONE || 'America/New_York')) {
      if (!days.has(day)) days.set(day, note);
    }
    state.days = days;
    state.fetchedAt = new Date();
    state.error = null;
  } catch (err) {
    state.error = err.message;
    console.error(`Days off calendar could not be read: ${err.message}`);
  }
}

function startCalendar() {
  if (!process.env.DAYS_OFF_CALENDAR_URL) return;
  refresh();
  setInterval(refresh, REFRESH_MS).unref();
}

function calendarDays() { return state.days; }
function calendarStatus() { return { connected: Boolean(process.env.DAYS_OFF_CALENDAR_URL), fetchedAt: state.fetchedAt, error: state.error }; }

module.exports = { parseIcsDays, startCalendar, refresh, calendarDays, calendarStatus };
