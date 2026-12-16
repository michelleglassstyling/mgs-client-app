// One email per client on the one-year anniversary of The Transformation, when Michelle
// switches it on in Settings. Runs with the other reminders every 15 minutes.
const db = require('./db');
const R = require('./rules');
const { send } = require('./email');
const { getSettings } = require('./referrals');

const first = (name) => String(name || '').trim().split(/\s+/)[0];

async function sendAnniversaryEmails(onDate = R.today()) {
  const set = await getSettings();
  if (set.anniversary_emails !== 'on') return 0;
  const appUrl = process.env.APP_URL || '';
  const { rows: clients } = await db.q("SELECT * FROM clients WHERE level = 'transformation' AND start_date IS NOT NULL");
  let sent = 0;
  for (const c of clients) {
    if (!R.anniversaryDue(c, onDate)) continue;
    const { rowCount } = await db.q("INSERT INTO nudges_sent (client_id, key) VALUES ($1, 'anniversary-1') ON CONFLICT DO NOTHING", [c.id]);
    if (!rowCount) continue;
    send({
      to: c.email,
      subject: 'A year ago, we started your Transformation',
      text: `Hi ${first(c.name)},\n\nA year ago this month, we started your Transformation, and I would love to hear how your wardrobe is working for you now. If you're ready for a refresh, The Update and The Style Strategy Hour are both waiting in your app${appUrl ? `:\n\n${appUrl}/work-with-me` : '.'}\n\nWith love,\nMichelle`,
    });
    sent += 1;
  }
  return sent;
}

module.exports = { sendAnniversaryEmails };
