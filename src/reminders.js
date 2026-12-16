const db = require('./db');
const { send } = require('./email');

// About 20 hours after Michelle taps "Picks are ready", if the order isn't marked placed yet,
// send the client one gentle reminder. Checks every 15 minutes.
const REMIND_AFTER_HOURS = 20;

async function sendDueReminders() {
  const { rows } = await db.q(
    `UPDATE requests r SET reminder_sent_at = now()
     FROM clients c
     WHERE c.id = r.client_id AND r.kind = 'mini_shop' AND r.status = 'picks_ready'
       AND r.reminder_sent_at IS NULL AND r.picks_ready_at < now() - interval '1 hour' * $1
     RETURNING c.name, c.email, c.hue_url`,
    [REMIND_AFTER_HOURS]
  );
  for (const c of rows) {
    await send({
      to: c.email,
      subject: 'A quick reminder about your picks',
      text: `Hi ${c.name.split(' ')[0]},\n\nJust a gentle reminder that your mini shop picks are waiting in your Hue & Stripe closet.${c.hue_url ? `\n\n${c.hue_url}` : ''}\n\nPlease mark each one "order this" or "pass" today, so I can place your order while everything is still in stock.\n\nWith love,\nMichelle`,
    });
  }
  return rows.length;
}

function startReminders() {
  const run = () => {
    sendDueReminders().catch((err) => console.error('Reminder check failed:', err.message));
    require('./seasonal').sendSeasonalEmails().catch((err) => console.error('Seasonal email check failed:', err.message));
    require('./moments').sendAnniversaryEmails().catch((err) => console.error('Anniversary email check failed:', err.message));
  };
  run();
  setInterval(run, 15 * 60 * 1000).unref();
}

module.exports = { startReminders, sendDueReminders };
