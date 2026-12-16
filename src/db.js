const { Pool, types } = require('pg');

// Return DATE columns as 'YYYY-MM-DD' strings instead of JS Dates.
types.setTypeParser(1082, (v) => v);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  level TEXT NOT NULL,
  start_date DATE,
  end_date DATE,
  payment_status TEXT NOT NULL DEFAULT 'active',
  hue_url TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS clients_email_idx ON clients (lower(email));

CREATE TABLE IF NOT EXISTS usage (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  item TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 1,
  happened_on DATE NOT NULL,
  note TEXT,
  request_id INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS usage_client_idx ON usage (client_id);

CREATE TABLE IF NOT EXISTS requests (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'submitted',
  due_on DATE,
  picks_ready_at TIMESTAMPTZ,
  reminder_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS requests_client_idx ON requests (client_id);

CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS days_off (
  day DATE PRIMARY KEY,
  note TEXT
);

ALTER TABLE clients ADD COLUMN IF NOT EXISTS ref_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS clients_ref_code_idx ON clients (ref_code);

-- A friend a client sent to Michelle. status: interested -> client.
-- reward: earned once the friend starts a 1:1 package, delivered once Michelle styles the Outfit Refresh.
CREATE TABLE IF NOT EXISTS referrals (
  id SERIAL PRIMARY KEY,
  referrer_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  friend_name TEXT,
  friend_email TEXT,
  status TEXT NOT NULL DEFAULT 'interested',
  friend_client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  reward TEXT,
  earned_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS referrals_referrer_idx ON referrals (referrer_id);
CREATE INDEX IF NOT EXISTS referrals_email_idx ON referrals (lower(friend_email));

-- Emails sent once, such as one seasonal shop nudge per client per season.
CREATE TABLE IF NOT EXISTS nudges_sent (
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, key)
);

-- Words and links Michelle edits on her Settings page.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

async function migrate() {
  await pool.query(SCHEMA);
}

const q = (text, params) => pool.query(text, params);

async function usedByItem(clientId, db = pool) {
  const { rows } = await db.query('SELECT item, COALESCE(SUM(amount),0)::int AS used FROM usage WHERE client_id=$1 GROUP BY item', [clientId]);
  return Object.fromEntries(rows.map((r) => [r.item, r.used]));
}

async function daysOffSet() {
  const { rows } = await q('SELECT day FROM days_off');
  const set = new Set(rows.map((r) => r.day));
  for (const day of require('./calendar').calendarDays().keys()) set.add(day);
  return set;
}

async function clientByEmail(email) {
  const { rows } = await q('SELECT * FROM clients WHERE lower(email)=lower($1)', [String(email || '').trim()]);
  return rows[0] || null;
}

async function clientById(id) {
  const { rows } = await q('SELECT * FROM clients WHERE id=$1', [id]);
  return rows[0] || null;
}

module.exports = { pool, q, migrate, usedByItem, daysOffSet, clientByEmail, clientById };
