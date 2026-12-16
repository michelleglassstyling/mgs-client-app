// What an Evolution client has used: entries Michelle logged by hand (adjustments included)
// plus seasonal shops, closet edits and quarterly calls that already happened on her Google Calendar.
const db = require('./db');
const R = require('./rules');
const calendar = require('./calendar');

const tz = () => process.env.APP_TIMEZONE || 'America/New_York';

function fromCalendar(client, now = new Date()) {
  if (!R.LEVELS[client.level] || !R.LEVELS[client.level].evolution || !client.start_date) return {};
  if (!calendar.calendarStatus().connected) return {};
  return R.calendarUsage(calendar.pastSessionsFor(client.email, now), client.start_date, client.end_date, tz());
}

async function usedFor(client, conn) {
  const used = await db.usedByItem(client.id, conn);
  for (const [k, n] of Object.entries(fromCalendar(client))) used[k] = (used[k] || 0) + n;
  return used;
}

// Calendar sessions of one kind (past or booked) between two dates, for the seasonal note.
function calendarCount(client, key, from, to) {
  if (!calendar.calendarStatus().connected) return 0;
  const seen = new Map();
  for (const x of [...calendar.pastSessionsFor(client.email), ...calendar.sessionsFor(client.email)]) {
    if (R.calendarItem(x.title) === key) seen.set(x.start.getTime(), x);
  }
  return R.calendarUsage([...seen.values()], from, to, tz())[key] || 0;
}

// Sessions counted from the calendar, newest first, for Michelle's history table.
function calendarHistory(client) {
  if (!R.LEVELS[client.level] || !R.LEVELS[client.level].evolution || !client.start_date) return [];
  return calendar.pastSessionsFor(client.email)
    .filter((x) => R.calendarItem(x.title))
    .map((x) => ({ day: x.start.toLocaleDateString('en-CA', { timeZone: tz() }), item: R.calendarItem(x.title), title: x.title }))
    .filter((h) => h.day >= client.start_date && (!client.end_date || h.day <= client.end_date));
}

// The client plus two dates the app works out on its own: wardrobe_on (her wardrobe appointment,
// from the calendar, done or booked) and bible_on (the day her Style Bible went into My Documents).
async function withMilestones(client) {
  if (!client) return client;
  const out = { ...client, wardrobe_on: null, bible_on: null };
  if (calendar.calendarStatus().connected) {
    out.wardrobe_on = R.wardrobeOn(client, [...calendar.pastSessionsFor(client.email), ...calendar.sessionsFor(client.email)], tz());
  }
  const { rows: [b] } = await db.q("SELECT to_char(MIN(created_at) AT TIME ZONE $2, 'YYYY-MM-DD') AS d FROM documents WHERE client_id=$1 AND title ~* 'bible'", [client.id, tz()]);
  out.bible_on = (b && b.d) || null;
  return out;
}

module.exports = { usedFor, fromCalendar, calendarCount, calendarHistory, withMilestones };
