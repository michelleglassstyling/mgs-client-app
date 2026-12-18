// Reads Michelle's Google Calendar through its secret iCal address (GOOGLE_CALENDAR_URL,
// or the older DAYS_OFF_CALENDAR_URL) and finds her days off, the way Calendly does:
// only events marked Busy count, and a day is off when a Busy event covers it all day
// or covers her whole workday (WORKDAY_HOURS, default 9-17).
// Read-only. Refreshed every 30 minutes; if a refresh fails, the last good copy is kept.
const R = require('./rules');

const REFRESH_MS = 30 * 60 * 1000;
const state = { days: new Map(), sessions: [], fetchedAt: null, error: null };

function unfold(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
}

function unescapeText(v) {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

// The fields of one VEVENT. Repeated ATTENDEE lines are gathered into fields.attendees.
function readFields(body) {
  const fields = { attendees: [] };
  for (const line of body.split('\n')) {
    const m = line.match(/^([A-Z-]+)((?:;[^:]*)?):(.*)$/);
    if (!m) continue;
    if (m[1] === 'ATTENDEE') {
      const email = (m[3].match(/mailto:(.+)$/i) || [])[1];
      const declined = /PARTSTAT=DECLINED/i.test(m[2]);
      if (email && !declined) fields.attendees.push(email.trim().toLowerCase());
    } else if (!(m[1] in fields)) fields[m[1]] = { params: m[2], value: m[3] };
  }
  return fields;
}

// A wall-clock time in a time zone -> the real moment (Date).
function zonedToDate(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const asIfUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess - (asIfUtc - guess));
}

// A DTSTART or DTEND line -> Date, or null for all-day values.
function toMoment(field, tz) {
  if (!field) return null;
  const v = field.value.trim();
  if (/VALUE=DATE(;|$)/i.test(field.params) || /^\d{8}$/.test(v)) return null;
  const n = (a, b) => Number(v.slice(a, b));
  if (v.endsWith('Z')) return new Date(Date.UTC(n(0, 4), n(4, 6) - 1, n(6, 8), n(9, 11), n(11, 13), n(13, 15)));
  const zone = (field.params.match(/TZID=([^;:]+)/i) || [])[1];
  let use = tz;
  try { if (zone) { new Intl.DateTimeFormat('en-US', { timeZone: zone }); use = zone; } } catch { /* unknown zone: use the app's */ }
  return zonedToDate(n(0, 4), n(4, 6), n(6, 8), n(9, 11), n(11, 13), use);
}

const URL_RE = /https:\/\/[^\s<>"\\]+/i;

// Client sessions: timed events with at least one guest, as
// [{ start, end, title, link, guests: [emails] }], sorted by start.
function parseIcsSessions(text) {
  const out = [];
  for (const block of unfold(text).split('BEGIN:VEVENT').slice(1)) {
    const fields = readFields(block.split('END:VEVENT')[0]);
    if (!fields.DTSTART || !fields.attendees.length) continue;
    if (fields.STATUS && /CANCELLED/i.test(fields.STATUS.value)) continue;
    const tz = process.env.APP_TIMEZONE || 'America/New_York';
    const start = toMoment(fields.DTSTART, tz);
    if (!start || Number.isNaN(start.getTime())) continue;
    const end = toMoment(fields.DTEND, tz) || new Date(start.getTime() + 60 * 60 * 1000);
    const location = fields.LOCATION ? unescapeText(fields.LOCATION.value) : '';
    // A location with words that are not a web address means she meets Michelle in person.
    const place = location.replace(new RegExp(URL_RE.source, 'gi'), '').replace(/^[\s,;]+|[\s,;]+$/g, '');
    const inPerson = place.length > 0;
    // Michelle meets on Zoom, never Google Meet: only a Zoom link becomes the Join button.
    const linkSource = [fields.LOCATION, fields['X-GOOGLE-CONFERENCE'], fields.DESCRIPTION].map((f) => (f ? f.value : '')).join(' ');
    const zoom = (linkSource.match(/https:\/\/[a-z0-9.-]*zoom\.us\/[^\s<>"\\]+/i) || [''])[0];
    const link = inPerson ? '' : zoom;
    const title = fields.SUMMARY ? unescapeText(fields.SUMMARY.value) : 'Session with Michelle';
    out.push({
      start, end,
      title,
      // "NO APPOINTMENT - Shopping": Michelle is out shopping for her, nothing to attend.
      noAppt: /no\s*appointment/i.test(title),
      link,
      inPerson,
      place,
      guests: fields.attendees,
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

const calendarUrl = () => process.env.GOOGLE_CALENDAR_URL || process.env.DAYS_OFF_CALENDAR_URL || '';

function workday() {
  const m = String(process.env.WORKDAY_HOURS || '9-17').match(/^(\d{1,2})-(\d{1,2})$/);
  const [from, to] = m ? [Number(m[1]), Number(m[2])] : [9, 17];
  return { from: from * 60, to: to * 60 };
}

// Local date and minutes after midnight in the app's time zone for a UTC moment.
function localParts(date, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

// Value of a DTSTART or DTEND line -> { day, min, allDay }
function parseWhen(params, value, tz) {
  const v = value.trim();
  const d = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
  if (/VALUE=DATE(;|$)/i.test(params) || /^\d{8}$/.test(v)) return { day: d, min: 0, allDay: true };
  const time = v.slice(9, 15);
  if (v.endsWith('Z')) {
    const utc = new Date(Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +time.slice(0, 2), +time.slice(2, 4), +time.slice(4, 6)));
    return { ...localParts(utc, tz), allDay: false };
  }
  return { day: d, min: Number(time.slice(0, 2)) * 60 + Number(time.slice(2, 4)), allDay: false };
}

// Days off found in an iCal feed, as [{ day, note }].
function parseIcsDays(text, tz = 'America/New_York', hours = workday()) {
  const out = [];
  const blocks = unfold(text).split('BEGIN:VEVENT').slice(1);
  for (const block of blocks) {
    const body = block.split('END:VEVENT')[0];
    const fields = readFields(body);
    if (!fields.DTSTART) continue;
    if (fields.STATUS && /CANCELLED/i.test(fields.STATUS.value)) continue;
    if (fields.TRANSP && /TRANSPARENT/i.test(fields.TRANSP.value)) continue; // marked Free
    const start = parseWhen(fields.DTSTART.params, fields.DTSTART.value, tz);
    if (!R.isValidDate(start.day)) continue;
    let end = fields.DTEND ? parseWhen(fields.DTEND.params, fields.DTEND.value, tz) : null;
    if (!end || !R.isValidDate(end.day)) end = start.allDay ? { day: R.addDays(start.day, 1), min: 0, allDay: true } : { ...start };
    // An end at midnight belongs to the day before.
    if (end.min === 0 && end.day > start.day) end = { day: R.addDays(end.day, -1), min: 24 * 60 };
    let last = end.day;
    if (R.daysBetween(start.day, last) > 366) last = R.addDays(start.day, 366);
    const note = fields.SUMMARY ? unescapeText(fields.SUMMARY.value) : '';
    for (let d = start.day; d <= last; d = R.addDays(d, 1)) {
      const from = d === start.day ? start.min : 0;
      const to = d === end.day ? end.min : 24 * 60;
      if (from <= hours.from && to >= hours.to) out.push({ day: d, note });
    }
  }
  return out;
}

async function refresh() {
  const url = calendarUrl();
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
    state.sessions = parseIcsSessions(text);
    state.fetchedAt = new Date();
    state.error = null;
  } catch (err) {
    state.error = err.message;
    console.error(`Days off calendar could not be read: ${err.message}`);
  }
}

function startCalendar() {
  if (!calendarUrl()) return;
  refresh();
  setInterval(refresh, REFRESH_MS).unref();
}

function calendarDays() { return state.days; }

// Upcoming sessions where this email is a guest (sessions that ended over an hour ago drop off).
function sessionsFor(email, now = new Date()) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return [];
  return state.sessions.filter((x) => x.guests.includes(e) && x.end.getTime() > now.getTime() - 60 * 60 * 1000);
}
// Sessions with this guest that have already ended, newest first.
function pastSessionsFor(email, now = new Date()) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return [];
  return state.sessions.filter((x) => x.guests.includes(e) && x.end.getTime() <= now.getTime()).reverse();
}
function calendarStatus() { return { connected: Boolean(calendarUrl()), fetchedAt: state.fetchedAt, error: state.error }; }

module.exports = { zonedToDate, parseIcsDays, parseIcsSessions, sessionsFor, pastSessionsFor, startCalendar, refresh, calendarDays, calendarStatus };
