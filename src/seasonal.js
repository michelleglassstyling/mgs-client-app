// Seasonal Shop nudges: a note in the client's app while spring or fall is open, and an
// optional email once per client per season (Settings: "Email a reminder when each season opens").
const db = require('./db');
const R = require('./rules');
const usage = require('./usage');
const { send } = require('./email');
const { getSettings } = require('./referrals');

const first = (name) => String(name || '').trim().split(/\s+/)[0];

async function nudgeFor(client, set, onDate = R.today()) {
  const open = R.openSeason(onDate, set);
  if (!open) return null;
  const { rows: [u] } = await db.q(
    "SELECT COALESCE(SUM(amount),0)::int AS n FROM usage WHERE client_id=$1 AND item='seasonal_shop' AND happened_on BETWEEN $2 AND $3",
    [client.id, open.start, open.end]);
  const fromCal = usage.calendarCount(client, 'seasonal_shop', open.start, open.end);
  const used = await usage.usedFor(client);
  const left = (R.allowances(client.level, used).find((a) => a.key === 'seasonal_shop') || { left: 0 }).left;
  const nudge = R.seasonalNudge(client, u.n + fromCal, left, onDate, set);
  if (nudge && nudge.kind === 'graduate' && !set.seasonal_shop_url) return null;
  return nudge;
}

function emailFor(client, nudge, set, voxerUrl) {
  const season = nudge.season;
  if (nudge.kind === 'evolution') {
    return {
      subject: `Your ${season} seasonal shop`,
      text: `Hi ${first(client.name)},\n\n${season === 'spring' ? 'Spring' : 'Fall'} is here, and that means it is time for your seasonal shop. Send me a Voxer with what is coming up for you this season, and we will set a date.\n\n${voxerUrl}\n\nWith love,\nMichelle`,
    };
  }
  return {
    subject: `The Update is open for ${season === 'spring' ? 'Spring' : 'Fall'}`,
    text: `Hi ${first(client.name)},\n\nThe Update, my seasonal refresh, is open, and I am booking ${season} spots for my Transformation graduates. If you would like one this season, you can grab your spot here:\n\n${set.seasonal_shop_url}\n\nWith love,\nMichelle`,
  };
}

async function sendSeasonalEmails(onDate = R.today()) {
  const set = await getSettings();
  if (set.season_emails !== 'on') return 0;
  const open = R.openSeason(onDate, set);
  if (!open) return 0;
  const key = `seasonal-${open.start.slice(0, 4)}-${open.season}`;
  const { rows: clients } = await db.q('SELECT * FROM clients WHERE id NOT IN (SELECT client_id FROM nudges_sent WHERE key=$1)', [key]);
  let sent = 0;
  for (const row of clients) {
    const c = await usage.withMilestones(row);
    const nudge = await nudgeFor(c, set, onDate);
    if (!nudge) continue;
    const { rowCount } = await db.q('INSERT INTO nudges_sent (client_id, key) VALUES ($1,$2) ON CONFLICT DO NOTHING', [c.id, key]);
    if (!rowCount) continue;
    send({ to: c.email, ...emailFor(c, nudge, set, process.env.VOXER_URL || 'https://web.voxer.com') });
    sent += 1;
  }
  return sent;
}

module.exports = { nudgeFor, sendSeasonalEmails, emailFor };
