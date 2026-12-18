// Business rules: levels, allowances, dates, business days and lead times.
// Dates are plain 'YYYY-MM-DD' strings everywhere, so time zones never shift a day.

// kind: which package family. yearLong: runs 12 months from her start date.
const LEVELS = {
  transformation: { title: 'The Transformation', sub: '', evolution: false, kind: 'transformation' },
  evolution_sd: { title: 'The Evolution', sub: 'new client', evolution: true, kind: 'evolution', yearLong: true },
  evolution_grad: { title: 'The Evolution', sub: 'Transformation graduate', evolution: true, kind: 'evolution', yearLong: true },
  front_row: { title: 'The Front Row', sub: '', evolution: false, kind: 'front_row', yearLong: true },
  refinement: { title: 'The Style Refinement', sub: '', evolution: false, kind: 'refinement' },
};
const kindOf = (client) => (LEVELS[client && client.level] || {}).kind || null;
const isYearLong = (level) => Boolean((LEVELS[level] || {}).yearLong);

// Evolution allowances. "requestable" items are used up when she submits a request form.
const ITEMS = [
  { key: 'seasonal_shop', label: 'Seasonal shops', short: 'Seasonal shop', allow: () => 2, note: 'Spring and fall' },
  { key: 'closet_edit', label: 'Closet edits', short: 'Closet edit', allow: () => 2 },
  { key: 'mini_shop', label: 'Mini shops', short: 'Mini shop', allow: () => 4, requestable: true },
  { key: 'occasion', label: 'Occasion Stylings', short: 'Occasion Styling', allow: () => 2, requestable: true },
  { key: 'quarterly_call', label: 'Quarterly look-ahead calls', short: 'Quarterly call', allow: () => 4, note: '30 minutes each' },
];
const ITEM = Object.fromEntries(ITEMS.map((i) => [i.key, i]));

const TRANSFORMATION_INCLUDES = [
  'Color analysis and body shape',
  'A closet session',
  'One shop',
  '20 styled looks',
  'Your mood board',
  'Your personal wardrobe bible',
  'About a month of Voxer access',
];

// Lead times for Occasion Styling, in days before the date.
const OCCASION_TYPES = {
  event: { label: 'An event', days: 42, weeks: 6, explain: 'An event needs at least 6 weeks, so there is time to find up to 3 options, have them delivered, try them on together and leave room for your tailor.' },
  trip_shop: { label: 'A trip, with a mini shop', days: 28, weeks: 4, explain: 'A trip with a mini shop needs at least 4 weeks before you leave.' },
  trip_pack: { label: 'A trip, packing from my own closet', days: 14, weeks: 2, explain: 'Packing from your own closet needs at least 2 weeks before you leave.' },
};

const PICKS_BUSINESS_DAYS = 5;

// ---------- The Front Row ----------
const FRONT_ROW_INCLUDES = [
  'Four private hours with me, one each quarter',
  'About 5 pieces shopped for you after each private hour',
  '5 looks styled with each shop, 20 for your year',
  'A virtual try-on after each shop',
  'The Front Row call every month',
  'Our WhatsApp group',
  'Every program in your library',
  'Priority booking for seasonal shops',
];

// ---------- The Style Refinement ----------
const REFINEMENT_INCLUDES = [
  'Your style development: color analysis, body shape and your Style Code',
  'A closet session',
  '10 looks styled in your digital closet',
];
// Checked off from Michelle's calendar. The looks are done once she marks them, which also
// sets the end date that finishes the package.
const REFINEMENT_JOURNEY = [
  { key: 'develop', label: 'Your style development: color, body shape and Style Code', test: (t) => /consult|colou?r|style\s*code|body/i.test(t) },
  { key: 'closet', label: 'Closet session', test: (t) => /closet/i.test(t) },
];
function refinementJourney(past, upcoming, looksDone) {
  const fits = (step, x) => !x.noAppt && step.test(String(x.title || ''));
  const steps = REFINEMENT_JOURNEY.map((step) => {
    if (looksDone || (past || []).some((x) => fits(step, x))) return { key: step.key, label: step.label, state: 'done' };
    const next = (upcoming || []).find((x) => fits(step, x));
    return next ? { key: step.key, label: step.label, state: 'booked', when: next.start } : { key: step.key, label: step.label, state: 'ahead' };
  });
  steps.push({ key: 'looks', label: '10 looks in your digital closet', state: looksDone ? 'done' : 'ahead' });
  return steps;
}

// ---------- Kajabi purchases ----------
// Which package a Kajabi offer is, from its title. Anything else returns null.
function kajabiPackage(title) {
  const t = String(title || '').toLowerCase();
  if (/front row/.test(t)) return /alumni|renew/.test(t) ? 'front_row_renew' : /masterclass/.test(t) ? null : 'front_row';
  if (/evolution/.test(t)) return 'evolution';
  if (/style refinement/.test(t)) return 'refinement';
  if (/\bupdate\b/.test(t)) return 'update';
  if (/transformation/.test(t)) return 'transformation';
  return null;
}

// What The Lounge does with a purchase. client is her record (or null), pkg from kajabiPackage.
// Returns { action, level, start }:
//   new: add her and send her invitation    change: move a finished client into the new package
//   renew: start her next year              update: start The Update in her app
//   tell: email Michelle, change nothing    note: only note it on her activity
function kajabiPlan(pkg, client, onDate) {
  if (!pkg) return { action: client ? 'note' : 'ignore' };
  if (pkg === 'update') return client ? { action: 'update' } : { action: 'tell', why: 'not_in_lounge' };
  const kind = pkg === 'front_row_renew' ? 'front_row' : pkg;
  const level = kind === 'evolution' ? (client && kindOf(client) === 'transformation' ? 'evolution_grad' : 'evolution_sd') : kind;
  if (!client) return { action: 'new', level, start: onDate };
  const ends = serviceEndedOn(client);
  const finished = (ends && ends < onDate) || isGraduate(client, onDate);
  const same = kindOf(client) === kind;
  if (same && (kind === 'front_row' || kind === 'evolution')) {
    const toEnd = client.end_date ? daysBetween(onDate, client.end_date) : null;
    const window = kind === 'front_row' ? FRONT_ROW_RENEW_DAYS : RENEW_WINDOW_DAYS;
    if (toEnd === null || toEnd > window) return pkg === 'front_row_renew' ? { action: 'tell', why: 'too_early' } : { action: 'note' };
    return { action: 'renew', level: client.level, start: toEnd >= 0 ? client.end_date : onDate };
  }
  if (same && !finished) return { action: 'note' };
  if (kind === 'evolution' && kindOf(client) === 'transformation') return { action: 'change', level, start: onDate };
  if (!finished && client.start_date) return { action: 'tell', why: 'active', level };
  return { action: 'change', level, start: onDate };
}

// ---------- date helpers ----------
function parse(d) {
  const [y, m, day] = String(d).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}
function fmt(dt) {
  return dt.toISOString().slice(0, 10);
}
function addDays(d, n) {
  const dt = parse(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fmt(dt);
}
function addMonths(d, n) {
  const dt = parse(d);
  const day = dt.getUTCDate();
  dt.setUTCDate(1);
  dt.setUTCMonth(dt.getUTCMonth() + n);
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(day, last));
  return fmt(dt);
}
function daysBetween(a, b) {
  return Math.round((parse(b) - parse(a)) / 86400000);
}
function isValidDate(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && fmt(parse(d)) === d;
}
// Today in Michelle's time zone (Fort Mill, SC by default).
function today(tz = process.env.APP_TIMEZONE || 'America/New_York') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function pretty(d) {
  if (!d) return '';
  return parse(d).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}
function prettyShort(d) {
  if (!d) return '';
  return parse(d).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
}

// ---------- holidays and business days ----------
function nthWeekday(year, month, weekday, n) {
  // month 0-11, weekday 0=Sun. n=-1 means last.
  if (n === -1) {
    const dt = new Date(Date.UTC(year, month + 1, 0));
    while (dt.getUTCDay() !== weekday) dt.setUTCDate(dt.getUTCDate() - 1);
    return fmt(dt);
  }
  const dt = new Date(Date.UTC(year, month, 1));
  while (dt.getUTCDay() !== weekday) dt.setUTCDate(dt.getUTCDate() + 1);
  dt.setUTCDate(dt.getUTCDate() + 7 * (n - 1));
  return fmt(dt);
}
function observed(year, month, day) {
  const dt = new Date(Date.UTC(year, month, day));
  if (dt.getUTCDay() === 6) dt.setUTCDate(dt.getUTCDate() - 1);
  if (dt.getUTCDay() === 0) dt.setUTCDate(dt.getUTCDate() + 1);
  return fmt(dt);
}
function federalHolidays(year) {
  return [
    { day: observed(year, 0, 1), name: "New Year's Day" },
    { day: nthWeekday(year, 0, 1, 3), name: 'Martin Luther King Jr. Day' },
    { day: nthWeekday(year, 1, 1, 3), name: "Presidents' Day" },
    { day: nthWeekday(year, 4, 1, -1), name: 'Memorial Day' },
    { day: observed(year, 5, 19), name: 'Juneteenth' },
    { day: observed(year, 6, 4), name: 'Independence Day' },
    { day: nthWeekday(year, 8, 1, 1), name: 'Labor Day' },
    { day: nthWeekday(year, 9, 1, 2), name: 'Columbus Day' },
    { day: observed(year, 10, 11), name: 'Veterans Day' },
    { day: nthWeekday(year, 10, 4, 4), name: 'Thanksgiving' },
    { day: observed(year, 11, 25), name: 'Christmas Day' },
  ];
}
function isBusinessDay(d, daysOff = new Set()) {
  const wd = parse(d).getUTCDay();
  if (wd === 0 || wd === 6) return false;
  if (daysOff.has(d)) return false;
  const y = parse(d).getUTCFullYear();
  for (const yr of [y, y + 1]) {
    if (federalHolidays(yr).some((h) => h.day === d)) return false;
  }
  return true;
}
// The date that is n business days after d (d itself does not count).
function addBusinessDays(d, n, daysOff = new Set()) {
  let cur = d;
  let left = n;
  while (left > 0) {
    cur = addDays(cur, 1);
    if (isBusinessDay(cur, daysOff)) left -= 1;
  }
  return cur;
}

// ---------- allowances ----------
// usedByItem: { mini_shop: 2, ... } (sum of usage amounts, adjustments included)
function allowances(level, usedByItem = {}) {
  if (!LEVELS[level] || !LEVELS[level].evolution) return [];
  return ITEMS.map((i) => {
    const total = i.allow(level);
    const used = Math.max(0, usedByItem[i.key] || 0);
    return { ...i, total, used, left: Math.max(0, total - used) };
  }).filter((i) => i.total > 0 || i.used > 0);
}

// Why a request form is locked, or null when she can submit.
function requestBlock(client, item, usedByItem, onDate = today()) {
  if (!LEVELS[client.level] || !LEVELS[client.level].evolution) return 'not_evolution';
  if (client.payment_status === 'paused') return 'paused';
  if (client.start_date && onDate < client.start_date) return 'not_started';
  if (client.end_date && onDate > client.end_date) return 'ended';
  const a = allowances(client.level, usedByItem).find((x) => x.key === item);
  if (!a || a.left <= 0) return 'none_left';
  return null;
}

function occasionCheck(type, date, onDate = today()) {
  const t = OCCASION_TYPES[type];
  if (!t) return { ok: false, reason: 'type' };
  if (!isValidDate(date)) return { ok: false, reason: 'date' };
  const earliest = addDays(onDate, t.days);
  return { ok: date >= earliest, earliest, reason: date >= earliest ? null : 'too_soon' };
}

// ---------- session lengths ----------
// Matched on the Google Calendar event title, first match wins. Minutes.
const SESSION_TYPES = [
  { key: 'wardrobe', match: /wardrobe/i, minutes: 180 },
  { key: 'closet', match: /closet/i, minutes: 300 },
  { key: 'color', match: /colou?r/i, minutes: 90, virtualMinutes: 60 },
  { key: 'look_ahead', match: /look[\s-]*ahead|quarterly/i, minutes: 30 },
  { key: 'consultation', match: /consult/i, minutes: 60 },
];

// A Transformation client graduates on the day of her wardrobe appointment (from Michelle's calendar,
// past or booked). With no wardrobe appointment on the calendar, day 90 after her start stands in.
// Voxer stays open until two weeks after her Style Bible goes into My Documents. If no Style Bible
// is added, Voxer closes five weeks after the wardrobe day. Voxer never runs past 60 days after the
// wardrobe day, so a Style Bible added for a past client does not reopen it.
const VOXER_AFTER_BIBLE_DAYS = 14;
const VOXER_NO_BIBLE_DAYS = 35;
const VOXER_MAX_DAYS = 60;
const WARDROBE_FALLBACK_DAYS = 90;
function wardrobeOn(client, sessions = [], tz = 'America/New_York') {
  if (!client.start_date) return null;
  const days = sessions.filter((x) => !x.noAppt && /wardrobe/i.test(String(x.title || '')))
    .map((x) => x.start.toLocaleDateString('en-CA', { timeZone: tz }))
    .filter((d) => d >= client.start_date).sort();
  return days[0] || null;
}
const isTransformation = (client) => kindOf(client) === 'transformation';
const graduateOn = (client) => (!isTransformation(client) || !client.start_date ? null
  : client.wardrobe_on || addDays(client.start_date, WARDROBE_FALLBACK_DAYS));
// An end date Michelle sets on a Transformation client also marks her finished once it passes.
const endedByDate = (client, onDate) => Boolean(client.end_date) && onDate > client.end_date;
const isGraduate = (client, onDate) => { const g = graduateOn(client); return (Boolean(g) && onDate >= g) || ((isTransformation(client) || kindOf(client) === 'refinement') && endedByDate(client, onDate)); };
function voxerUntil(client) {
  const g = graduateOn(client);
  if (!g) return null;
  const max = addDays(g, VOXER_MAX_DAYS);
  const until = client.bible_on ? addDays(client.bible_on, VOXER_AFTER_BIBLE_DAYS) : addDays(g, VOXER_NO_BIBLE_DAYS);
  let last = until < max ? until : max;
  // An end date she set closes Voxer then, if that comes sooner.
  if (client.end_date && client.end_date < last) last = client.end_date;
  return last;
}
// Michelle can switch Voxer off for any client (show_voxer false), whatever the dates say.
// The Evolution: Voxer closes when her year ends.
const voxerOpen = (client, onDate) => {
  if (client.show_voxer === false) return false;
  const lvl = LEVELS[client.level];
  if (lvl && lvl.evolution) return !client.end_date || onDate <= client.end_date;
  // The Front Row has its WhatsApp group instead, and The Update has no Voxer.
  if (lvl && lvl.kind !== 'transformation') return false;
  const u = voxerUntil(client); return !u || onDate <= u;
};
// An Evolution year that is over: My Year goes away, and the "year is complete" card shows for 30 days.
const yearEnded = (client, onDate) => Boolean(isYearLong(client.level) && client.end_date && onDate > client.end_date);

// When to ask for a Google review, while the joy is fresh: 7 days after her Transformation
// wardrobe appointment, or the day her Evolution year ends.
const REVIEW_AFTER_WARDROBE_DAYS = 7;
function reviewDue(client, onDate, pastSessions = [], tz = 'America/New_York') {
  const lvl = LEVELS[client.level];
  if (!lvl || !client.start_date) return false;
  if (lvl.yearLong) return Boolean(client.end_date) && onDate >= client.end_date;
  if (lvl.kind !== 'transformation') return false;
  const wardrobe = pastSessions.find((x) => !x.noAppt && /wardrobe/i.test(String(x.title || ''))
    && x.start.toLocaleDateString('en-CA', { timeZone: tz }) >= client.start_date);
  if (!wardrobe) return false;
  return onDate >= addDays(wardrobe.end.toLocaleDateString('en-CA', { timeZone: tz }), REVIEW_AFTER_WARDROBE_DAYS);
}

// The Transformation, step by step, checked off from Michelle's calendar and her documents.
const JOURNEY = [
  { key: 'consult', label: 'Initial style consultation', test: (t) => /consult/i.test(t) },
  { key: 'color', label: 'Color analysis', test: (t) => /colou?r/i.test(t) },
  { key: 'closet', label: 'Closet session', test: (t) => /closet/i.test(t) },
  { key: 'shop', label: 'Shopping day', shopping: true },
  { key: 'wardrobe', label: 'Wardrobe appointment', test: (t) => /wardrobe/i.test(t) },
];
// past: sessions that ended (newest first); upcoming: booked (soonest first).
// finished: her Transformation is over (a past client, or after her wardrobe day), so every step
// counts as done even when the old events are not on the calendar.
function transformationJourney(past, upcoming, hasBible, finished = false) {
  const fits = (step, x) => (step.shopping ? Boolean(x.noAppt) : !x.noAppt && step.test(String(x.title || '')));
  const steps = JOURNEY.map((step) => {
    if (finished || (past || []).some((x) => fits(step, x))) return { key: step.key, label: step.label, state: 'done' };
    const next = (upcoming || []).find((x) => fits(step, x));
    return next ? { key: step.key, label: step.label, state: 'booked', when: next.start } : { key: step.key, label: step.label, state: 'ahead' };
  });
  steps.push({ key: 'bible', label: 'Your Style Bible', state: hasBible || finished ? 'done' : 'ahead' });
  return steps;
}

// A welcome card for her first three weeks.
const START_HERE_DAYS = 21;
const startHereDue = (client, onDate) => Boolean(client.start_date) && onDate >= client.start_date && daysBetween(client.start_date, onDate) < START_HERE_DAYS;

// A note on the one-year anniversary of The Transformation, shown for a month.
const anniversaryDue = (client, onDate) => kindOf(client) === 'transformation' && Boolean(client.start_date)
  && onDate >= addMonths(client.start_date, 12) && onDate < addDays(addMonths(client.start_date, 12), 30);

// Evolution sessions the app counts from Michelle's Google Calendar, so she never logs them twice.
const CALENDAR_ITEMS = [
  { key: 'seasonal_shop', match: /seasonal|the update/i },
  { key: 'closet_edit', match: /closet/i },
  { key: 'quarterly_call', match: /look[\s-]*ahead|quarterly/i },
];
const calendarItem = (title) => (CALENDAR_ITEMS.find((x) => x.match.test(String(title || ''))) || {}).key || null;

// { seasonal_shop: 1, ... } for sessions whose local date falls between from and to (inclusive).
function calendarUsage(sessions, from, to, tz = 'America/New_York') {
  const out = {};
  for (const x of sessions || []) {
    if (x.noAppt) continue;
    const key = calendarItem(x.title);
    if (!key) continue;
    const day = x.start.toLocaleDateString('en-CA', { timeZone: tz });
    if (day < from || (to && day > to)) continue;
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

// How long to plan for: Michelle's set length for known sessions, otherwise the calendar's.
function sessionMinutes(title, inPerson, calendarMinutes) {
  const t = SESSION_TYPES.find((x) => x.match.test(String(title || '')));
  if (t) return !inPerson && t.virtualMinutes ? t.virtualMinutes : t.minutes;
  return calendarMinutes > 0 ? Math.round(calendarMinutes) : null;
}

function prettyLength(min) {
  if (!min) return '';
  if (min < 60) return `${min} minutes`;
  const h = Math.round((min / 60) * 2) / 2;
  return `${h} ${h === 1 ? 'hour' : 'hours'}`;
}

// ---------- seasonal shop windows ----------
// Windows are month-day pairs ("03-01" to "04-30"). With priority booking on, Evolution clients and
// Front Row members can see a season open earlier, on their own dates (spring_evolution_start,
// spring_front_row_start and the same for fall). tiers: which early dates apply to this client.
const MD = /^\d\d-\d\d$/;
function priorityFrom(season, win, tiers) {
  if (win.priority_on !== 'on' || !tiers || !tiers.length) return null;
  const from = win[`${season}_start`];
  const dates = tiers.map((t) => win[`${season}_${t}_start`]).filter((d) => MD.test(d || '') && d < from).sort();
  return dates[0] || null;
}
// Returns { season, start, end, everyone, priority } or null. start is the day this client's window
// opened (her priority day, or the day it opens for everyone); everyone is the day it opens for all.
function openSeason(onDate, win, tiers = []) {
  const md = onDate.slice(5);
  for (const season of ['spring', 'fall']) {
    const from = win[`${season}_start`];
    const to = win[`${season}_end`];
    if (!MD.test(from || '') || !MD.test(to || '')) continue;
    const early = priorityFrom(season, win, tiers);
    const begin = early || from;
    if (md >= begin && md <= to) {
      const y = onDate.slice(0, 4);
      return { season, start: `${y}-${begin}`, end: `${y}-${to}`, everyone: `${y}-${from}`, priority: md < from };
    }
  }
  return null;
}
// The early-access groups a client belongs to.
function priorityTiers(client, onDate) {
  const lvl = LEVELS[client.level];
  const tiers = [];
  const current = !(client.end_date && onDate > client.end_date);
  if (lvl && lvl.evolution && current) tiers.push('evolution');
  if (lvl && lvl.kind === 'front_row' && current) tiers.push('front_row');
  return tiers;
}

// Which seasonal shop nudge a client should see on a date, if any:
// 'evolution' (use one of hers), 'graduate' (book the standalone shop) or null.
// priority: true while she is seeing it before it opens for everyone.
function seasonalNudge(client, usedThisSeason, seasonalLeft, onDate, win) {
  const open = openSeason(onDate, win, priorityTiers(client, onDate));
  if (!open) return null;
  const lvl = LEVELS[client.level];
  if (!lvl) return null;
  const ended = client.end_date && onDate > client.end_date;
  if (lvl.evolution && !ended) {
    if (client.payment_status === 'paused' || (client.start_date && onDate < client.start_date)) return null;
    if (usedThisSeason > 0 || seasonalLeft <= 0) return null;
    return { kind: 'evolution', ...open };
  }
  const graduated = ended || isGraduate(client, onDate) || lvl.kind === 'front_row';
  return graduated ? { kind: 'graduate', ...open } : null;
}

// ---------- picks to review ----------
// Once Michelle marks picks ready, the client has 24 hours to mark each piece in Hue & Stripe.
const PICKS_HOURS = 24;
const REVIEW_PICKS_KINDS = ['Seasonal shop', 'The Update', 'Shopping day'];
// How a picks label sits in a sentence: "Your Update picks", "Your Front Row picks", "Your seasonal shop picks".
const picksWord = (label) => (label === 'The Update' ? 'Update' : label === 'Front Row' ? 'Front Row' : String(label || 'shopping').toLowerCase());
function requestLabel(r) {
  if (r.kind === 'mini_shop') return 'Mini shop';
  if (r.kind === 'review_picks') return (r.details && r.details.label) || 'Shopping';
  return 'Occasion Styling';
}
const picksDeadline = (readyAt) => (readyAt ? new Date(new Date(readyAt).getTime() + PICKS_HOURS * 3600 * 1000) : null);

// ---------- after-session offer ----------
// The newest ended session that matches the offer's title words (comma separated; empty means
// any session), and the last day the offer is good for. Null when nothing qualifies.
function afterSessionOffer(pastSessions, set, onDate, tz = 'America/New_York') {
  if (set.after_offer_on !== 'on' || !set.after_offer_url) return null;
  const days = Math.min(60, Math.max(1, parseInt(set.after_offer_days, 10) || 7));
  const words = String(set.after_offer_match || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
  for (const x of pastSessions) {
    if (x.noAppt) continue;
    if (words.length && !words.some((w) => String(x.title).toLowerCase().includes(w))) continue;
    const sessionDay = x.end.toLocaleDateString('en-CA', { timeZone: tz });
    const lastDay = addDays(sessionDay, days);
    if (onDate > lastDay) return null; // the newest match has expired, so older ones have too
    return { session: x, lastDay };
  }
  return null;
}

// ---------- next steps after a package ----------
const RENEW_WINDOW_DAYS = 60;
const FRONT_ROW_RENEW_DAYS = 30;

// What a client sees about her next step: { renew, evolution, more } flags.
// renew: Evolution client in the last 60 days of her year or up to 60 days after it ends.
// evolution: a Transformation graduate. more: anyone who has finished a package.
// show_evolution is Michelle's switch on each client: when it is off, she never sees The Evolution
// (a first year or a renewal). The Evolution appears for a graduate once her Style Bible is in
// My Documents (bible_on), or once her Voxer weeks are over, whichever comes first.
function nextSteps(client, onDate) {
  const lvl = LEVELS[client.level];
  if (!lvl) return { renew: false, evolution: false, more: false };
  const suggest = client.show_evolution !== false;
  // The Front Row: the alumni renewal shows for her last 30 days and closes when her year ends,
  // because after that she rejoins at the full price (on Work With Me).
  if (lvl.kind === 'front_row') {
    if (!client.end_date) return { renew: false, evolution: false, more: false };
    const toEnd = daysBetween(onDate, client.end_date);
    return { renew: toEnd >= 0 && toEnd <= FRONT_ROW_RENEW_DAYS, evolution: false, more: onDate > client.end_date };
  }
  if (lvl.kind === 'refinement') return { renew: false, evolution: false, more: endedByDate(client, onDate) };
  if (lvl.evolution) {
    if (!client.end_date) return { renew: false, evolution: false, more: false };
    const toEnd = daysBetween(onDate, client.end_date);
    const ended = onDate > client.end_date;
    return { renew: suggest && toEnd <= RENEW_WINDOW_DAYS && toEnd >= -RENEW_WINDOW_DAYS, evolution: false, more: ended };
  }
  const graduated = isGraduate(client, onDate);
  const ready = Boolean(client.bible_on) || !voxerOpen(client, onDate);
  return { renew: false, evolution: suggest && graduated && ready, more: graduated, voxerUntil: voxerUntil(client) };
}

// When her service ended: The Transformation ends when her Voxer weeks close; The Evolution on her end date.
function serviceEndedOn(client) {
  const lvl = LEVELS[client.level];
  if (!lvl) return null;
  return lvl.kind === 'transformation' ? voxerUntil(client) : client.end_date || null;
}
// About 30 days after her service ends (and for past clients), these offers go to the top of
// Work With Me, in this order. Everything else follows in the order set in Settings.
const AFTER_SERVICE_DAYS = 30;
const AFTER_SERVICE_OFFERS = ['front row', 'elevae activated', 'style lab', 'the update', 'style expansion', 'outfit refresh', 'style strategy hour'];
function afterServiceOrder(client, onDate) {
  const ended = serviceEndedOn(client);
  return Boolean(ended) && onDate >= addDays(ended, AFTER_SERVICE_DAYS);
}
function orderOffers(offers, prioritize) {
  if (!prioritize) return offers;
  const rank = (o) => { const n = String(o.name || '').toLowerCase(); const i = AFTER_SERVICE_OFFERS.findIndex((k) => n.includes(k)); return i < 0 ? AFTER_SERVICE_OFFERS.length : i; };
  return offers.map((o, i) => ({ o, i })).sort((a, b) => rank(a.o) - rank(b.o) || a.i - b.i).map((x) => x.o);
}

// ---------- Front Row quarters, shops and calls ----------
// Her year has four quarters, each starting on the same day of the month as her start date.
function frontRowQuarters(client) {
  if (!client.start_date) return [];
  return [1, 2, 3, 4].map((n) => ({ n, from: addMonths(client.start_date, 3 * (n - 1)), to: addDays(addMonths(client.start_date, 3 * n), -1) }));
}
function currentQuarter(client, onDate) {
  return frontRowQuarters(client).find((q) => onDate >= q.from && onDate <= q.to) || null;
}
// The Front Row call: the second Thursday of every month, 12 to 2pm Eastern.
function secondThursday(y, m) {
  const firstDay = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const day = 1 + ((4 - firstDay + 7) % 7) + 7;
  return `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
// Michelle's changes, saved in Settings as lines like "2027-03-11>2027-03-18" (moved) or "2027-07-08>" (no call).
function parseCallChanges(text) {
  const out = {};
  for (const line of String(text || '').split(/\n/)) {
    const m = line.trim().match(/^(\d{4}-\d\d-\d\d)>(\d{4}-\d\d-\d\d)?$/);
    if (m) out[m[1]] = m[2] || '';
  }
  return out;
}
// The next Front Row call dates from onDate, with Michelle's moved and cancelled calls applied.
function frontRowCallDates(onDate, count = 1, changesText = '') {
  const changes = parseCallChanges(changesText);
  let [y, m] = onDate.split('-').map(Number);
  m -= 1; if (m < 1) { m = 12; y -= 1; }
  const out = [];
  for (let i = 0; i < count + 14 && out.length < count + 2; i++) {
    const usual = secondThursday(y, m);
    const d = usual in changes ? changes[usual] : usual;
    if (d && d >= onDate) out.push(d);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return [...new Set(out)].sort().slice(0, count);
}
const nextFrontRowCall = (onDate, changesText = '') => frontRowCallDates(onDate, 1, changesText)[0] || null;
// Calendar titles the shop steps are matched on.
const SHOP_CALL = { front_row: /private hour|quarterly|look[\s-]*ahead/i, update: /intake|the update/i };
const TRYON = /try[\s-]*on/i;
const isShopCall = (program, title) => !TRYON.test(String(title || '')) && Boolean(SHOP_CALL[program]) && SHOP_CALL[program].test(String(title || ''));
const isTryOn = (title) => TRYON.test(String(title || ''));
const TRYON_AFTER_DAYS = 7;
// Where a Front Row or Update shop stands. shop: { call_done_on, request_id, request_status, ordered_at, tryon_done_on }.
// call -> shopping -> picks (her 24 hours) -> on_the_way (a week after ordering) -> tryon -> done.
function shopStage(shop, now = new Date()) {
  if (!shop.call_done_on) return 'call';
  if (!shop.request_id) return 'shopping';
  if (!shop.ordered_at) return 'picks';
  if (shop.tryon_done_on) return 'done';
  return now.getTime() < tryOnOpens(shop).getTime() ? 'on_the_way' : 'tryon';
}
const tryOnOpens = (shop) => new Date(new Date(shop.ordered_at).getTime() + TRYON_AFTER_DAYS * 24 * 3600 * 1000);

module.exports = {
  kindOf, isYearLong, FRONT_ROW_INCLUDES, frontRowQuarters, currentQuarter, secondThursday, nextFrontRowCall, frontRowCallDates, parseCallChanges,
  SHOP_CALL, isShopCall, isTryOn, TRYON_AFTER_DAYS, shopStage, tryOnOpens, picksWord,
  yearEnded,
  serviceEndedOn, AFTER_SERVICE_DAYS, AFTER_SERVICE_OFFERS, afterServiceOrder, orderOffers,
  CALENDAR_ITEMS, calendarItem, calendarUsage, reviewDue, isGraduate,
  JOURNEY, transformationJourney, startHereDue, anniversaryDue,
  kajabiPackage, kajabiPlan,
  nextSteps, RENEW_WINDOW_DAYS, FRONT_ROW_RENEW_DAYS, REFINEMENT_INCLUDES, REFINEMENT_JOURNEY, refinementJourney,
  afterSessionOffer,
  openSeason, seasonalNudge, priorityTiers,
  wardrobeOn, graduateOn, voxerUntil, voxerOpen, VOXER_AFTER_BIBLE_DAYS, VOXER_NO_BIBLE_DAYS, WARDROBE_FALLBACK_DAYS,
  picksDeadline, PICKS_HOURS, REVIEW_PICKS_KINDS, requestLabel,
  SESSION_TYPES, sessionMinutes, prettyLength,
  LEVELS, ITEMS, ITEM, TRANSFORMATION_INCLUDES, OCCASION_TYPES, PICKS_BUSINESS_DAYS,
  addDays, addMonths, daysBetween, isValidDate, today, pretty, prettyShort,
  federalHolidays, isBusinessDay, addBusinessDays, allowances, requestBlock, occasionCheck,
};
