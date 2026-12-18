// Client activity, for Michelle's eyes only. Nothing here is shown to the client, and nothing is
// recorded while Michelle previews a client's app. Recording never gets in the way of a page:
// if it fails, the page still loads.
const db = require('./db');
const R = require('./rules');

async function record(clientId, kind, detail = null) {
  try {
    if (kind === 'visit') {
      await db.q("INSERT INTO activity (client_id, kind, day) VALUES ($1, 'visit', $2) ON CONFLICT DO NOTHING", [clientId, R.today()]);
    } else {
      await db.q('INSERT INTO activity (client_id, kind, detail, day) VALUES ($1, $2, $3, $4)', [clientId, kind, detail ? String(detail).slice(0, 200) : null, R.today()]);
    }
  } catch (err) { console.error(`Activity not recorded: ${err.message}`); }
}

// For the client list: the last day each client opened The Lounge. Sign-ins from before activity
// was recorded count too.
async function lastSeenMap() {
  const { rows } = await db.q(`SELECT c.id,
      GREATEST((SELECT MAX(a.created_at) FROM activity a WHERE a.client_id = c.id AND a.kind = 'visit'),
               (SELECT MAX(t.used_at) FROM login_tokens t WHERE lower(t.email) = lower(c.email))) AS last_seen
    FROM clients c`);
  return Object.fromEntries(rows.map((r) => [r.id, r.last_seen]));
}

// For her page.
async function summary(client) {
  const { rows: [s] } = await db.q(`SELECT
      (SELECT MIN(t.used_at) FROM login_tokens t WHERE lower(t.email) = lower($2)) AS first_in,
      GREATEST((SELECT MAX(created_at) FROM activity WHERE client_id = $1 AND kind = 'visit'),
               (SELECT MAX(t.used_at) FROM login_tokens t WHERE lower(t.email) = lower($2))) AS last_in,
      (SELECT COUNT(*)::int FROM activity WHERE client_id = $1 AND kind = 'visit' AND day > $3) AS days30`,
  [client.id, client.email, R.addDays(R.today(), -30)]);
  const { rows: events } = await db.q("SELECT kind, detail, created_at FROM activity WHERE client_id = $1 AND kind <> 'visit' ORDER BY created_at DESC LIMIT 15", [client.id]);
  return { ...s, events };
}

module.exports = { record, lastSeenMap, summary };
