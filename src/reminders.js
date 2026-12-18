const db = require('./db');
const { send } = require('./email');
const R = require('./rules');

// About 20 hours after Michelle sends picks (a mini shop, seasonal shop, The Update or a shopping day), if the order isn't marked placed yet,
// send the client one gentle reminder. Checks every 15 minutes.
const REMIND_AFTER_HOURS = 20;

async function sendDueReminders() {
  const { rows } = await db.q(
    `UPDATE requests r SET reminder_sent_at = now()
     FROM clients c
     WHERE c.id = r.client_id AND r.kind IN ('mini_shop', 'review_picks') AND r.status = 'picks_ready'
       AND r.reminder_sent_at IS NULL AND r.picks_ready_at < now() - interval '1 hour' * $1
     RETURNING c.name, c.email, c.hue_url, r.kind, r.details`,
    [REMIND_AFTER_HOURS]
  );
  for (const c of rows) {
    await send({
      to: c.email,
      subject: 'A quick reminder about your picks',
      text: `Hi ${c.name.split(' ')[0]},\n\nJust a gentle reminder that your ${c.kind === 'mini_shop' ? 'mini shop' : R.picksWord((c.details || {}).label)} picks are waiting in your Hue & Stripe closet, and you have about four hours left to choose.${c.hue_url ? `\n\n${c.hue_url}` : ''}\n\nPlease put a heart on each piece you would like me to order before your time runs out, and if I asked you about a color, leave a comment next to the heart. I don't re-source anything that sells out before you choose, so it helps to decide while everything is still in stock.\n\nWith love,\nMichelle`,
    });
  }
  return rows.length;
}

function startReminders() {
  const run = () => {
    sendDueReminders().catch((err) => console.error('Reminder check failed:', err.message));
    require('./seasonal').sendSeasonalEmails().catch((err) => console.error('Seasonal email check failed:', err.message));
    require('./moments').sendAnniversaryEmails().catch((err) => console.error('Anniversary email check failed:', err.message));
    require('./referrals').getSettings().then((set) => require('./shops').sendTryOnEmails(set)).catch((err) => console.error('Try-on email check failed:', err.message));
  };
  run();
  setInterval(run, 15 * 60 * 1000).unref();
}

module.exports = { startReminders, sendDueReminders };
