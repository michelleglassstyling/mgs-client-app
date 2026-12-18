// Front Row quarterly shops and Updates. Each one moves through the same steps:
// her call (private hour or intake call), Michelle shops, her 24-hour picks countdown,
// the order, then a virtual try-on that opens about a week after the order.
// Calls and try-ons fill in by themselves from Michelle's Google Calendar, so she only marks
// "Picks are ready" and "Ordered", the same two buttons she already uses for every shop.
const db = require('./db');
const R = require('./rules');
const calendar = require('./calendar');
const { send } = require('./email');

const tz = () => process.env.APP_TIMEZONE || 'America/New_York';
const localDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: tz() });
const first = (name) => String(name || '').trim().split(/\s+/)[0];

const PICKS_LABEL = { front_row: 'Front Row', update: 'The Update' };

async function rowsFor(clientId) {
  const { rows } = await db.q(
    `SELECT s.*, r.status AS request_status FROM shops s LEFT JOIN requests r ON r.id = s.request_id
     WHERE s.client_id=$1 ORDER BY s.created_at`, [clientId]);
  return rows;
}

// Fill in calls and try-ons from the calendar, and open a Front Row quarter's shop once
// her private hour for that quarter has happened.
async function sync(client) {
  if (!client || !calendar.calendarStatus().connected) return;
  const past = calendar.pastSessionsFor(client.email);
  if (!past.length) return;
  const rows = await rowsFor(client.id);
  if (R.kindOf(client) === 'front_row') {
    for (const q of R.frontRowQuarters(client)) {
      if (rows.some((s) => s.program === 'front_row' && !s.past_year && s.quarter === q.n)) continue;
      const call = past.find((x) => !x.noAppt && R.isShopCall('front_row', x.title) && localDay(x.start) >= q.from && localDay(x.start) <= q.to);
      if (call) {
        await db.q("INSERT INTO shops (client_id, program, quarter, call_done_on) VALUES ($1,'front_row',$2,$3) ON CONFLICT DO NOTHING", [client.id, q.n, localDay(call.start)]);
      }
    }
  }
  for (const s of rows) {
    if (!s.call_done_on && s.program === 'update') {
      // An intake call from a couple of weeks before the Update was started counts too.
      const since = R.addDays(localDay(s.created_at), -14);
      const call = past.find((x) => !x.noAppt && R.isShopCall('update', x.title) && localDay(x.start) >= since);
      if (call) await db.q('UPDATE shops SET call_done_on=$2 WHERE id=$1 AND call_done_on IS NULL', [s.id, localDay(call.start)]);
    }
    if (s.ordered_at && !s.tryon_done_on) {
      const tryon = past.find((x) => !x.noAppt && R.isTryOn(x.title) && x.start.getTime() > new Date(s.ordered_at).getTime());
      if (tryon) await db.q('UPDATE shops SET tryon_done_on=$2 WHERE id=$1 AND tryon_done_on IS NULL', [s.id, localDay(tryon.start)]);
    }
  }
}

// Every shop for a client, each with its stage.
async function listFor(client) {
  await sync(client);
  return (await rowsFor(client.id)).map((s) => ({ ...s, stage: R.shopStage(s) }));
}

// Her next booked session that matches a step, if any.
function booked(client, test) {
  if (!calendar.calendarStatus().connected) return null;
  return calendar.sessionsFor(client.email).find((x) => !x.noAppt && test(x.title) && x.start.getTime() > Date.now()) || null;
}

async function markCall(clientId, program, quarter) {
  const t = R.today();
  if (program === 'front_row') {
    await db.q("INSERT INTO shops (client_id, program, quarter, call_done_on) VALUES ($1,'front_row',$2,$3) ON CONFLICT DO NOTHING", [clientId, quarter, t]);
  }
}

// Michelle's "Picks are ready": starts the same 24-hour countdown and email every shop uses.
async function picksReady(shopId) {
  const { rows: [s] } = await db.q('SELECT * FROM shops WHERE id=$1', [shopId]);
  if (!s || s.request_id) return null;
  const { rows: [r] } = await db.q("INSERT INTO requests (client_id, kind, details, status, picks_ready_at) VALUES ($1,'review_picks',$2,'picks_ready',now()) RETURNING id",
    [s.client_id, { label: PICKS_LABEL[s.program] || 'Shopping' }]);
  await db.q('UPDATE shops SET request_id=$2, call_done_on=COALESCE(call_done_on, $3) WHERE id=$1', [s.id, r.id, R.today()]);
  return { shop: s, label: PICKS_LABEL[s.program] };
}

// "Ordered" on the countdown: the try-on button opens a week later.
async function ordered(requestId) {
  await db.q('UPDATE shops SET ordered_at=now() WHERE request_id=$1 AND ordered_at IS NULL', [requestId]);
}

// About a week after the order, one email asking her to book her try-on.
async function sendTryOnEmails(set) {
  const { rows } = await db.q(
    `SELECT s.id, s.program, c.name, c.email FROM shops s JOIN clients c ON c.id = s.client_id
     WHERE s.ordered_at IS NOT NULL AND s.tryon_done_on IS NULL AND s.tryon_email_at IS NULL
       AND s.ordered_at < now() - interval '1 day' * $1 AND s.ordered_at > now() - interval '30 days'`, [R.TRYON_AFTER_DAYS]);
  let sent = 0;
  for (const s of rows) {
    const link = s.program === 'front_row' ? set.front_row_tryon_url : set.update_tryon_url;
    if (!link) continue;
    const { rowCount } = await db.q('UPDATE shops SET tryon_email_at=now() WHERE id=$1 AND tryon_email_at IS NULL', [s.id]);
    if (!rowCount) continue;
    await send({
      to: s.email,
      subject: 'Time to book your try-on',
      text: `Hi ${first(s.name)},\n\nYour new pieces should be with you by now, so it's time for your virtual try-on. We'll put everything on you and style it together, and anything that doesn't work for you, you mail back yourself.\n\nBook your try-on here:\n${link}\n\nWith love,\nMichelle`,
    });
    sent += 1;
  }
  return sent;
}

// She renewed The Front Row: her new year starts the day the old one ends. Last year's shops
// stay in her history (a shop still in progress finishes as normal) and her four quarters start fresh.
async function renewFrontRow(clientId) {
  const { rows: [c] } = await db.q('SELECT * FROM clients WHERE id=$1', [clientId]);
  if (!c || R.kindOf(c) !== 'front_row' || !c.end_date) return null;
  const start = c.end_date;
  const end = R.addMonths(start, 12);
  await db.q("UPDATE clients SET start_date=$2, end_date=$3, payment_status='active', front_row_since=COALESCE(front_row_since, start_date) WHERE id=$1", [clientId, start, end]);
  await db.q("UPDATE shops SET past_year=true WHERE client_id=$1 AND program='front_row'", [clientId]);
  return { start, end };
}

module.exports = { sync, listFor, booked, markCall, picksReady, ordered, sendTryOnEmails, renewFrontRow, PICKS_LABEL };
