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
ALTER TABLE clients ADD COLUMN IF NOT EXISTS show_evolution BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS show_voxer BOOLEAN NOT NULL DEFAULT true;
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

-- Offers shown to clients who have finished The Transformation or The Evolution.
-- Each shows only once it has a link and is switched on.
CREATE TABLE IF NOT EXISTS offers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  url TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  position INTEGER NOT NULL DEFAULT 0
);
INSERT INTO offers (name, description, url, position)
SELECT * FROM (VALUES
  ('The Update', 'A deeper seasonal refresh for Spring or Fall. We look at what needs to shift, shop with purpose and make everything work together for the season ahead.', 'https://www.michelleglassstyling.com/update', 1),
  ('The Travel Edit', 'Tell me where you are going and what is on the itinerary, and I will build your packing plan for a trip of up to one week: the pieces to bring and the outfits they make for each day.', 'https://www.michelleglassstyling.com/offers/2a6254Gs/checkout', 2),
  ('The Glam', 'One-on-one styling for a photo shoot, a speaking engagement or a big event, so you walk in prepared and focused on the moment instead of your outfit.', 'https://www.michelleglassstyling.com/glam', 3),
  ('The Brand Edit', 'We style what you already own so your wardrobe carries your brand clearly across photos, content and every professional setting.', 'https://www.michelleglassstyling.com/branding', 4),
  ('The Brand Elevation', 'Brand looks built from your closet, plus new pieces where you need them, for the moment your role grows and your image needs more range.', 'https://www.michelleglassstyling.com/branding', 5),
  ('The Outfit Refresh', 'Eight fresh outfits styled from the wardrobe you already own and added to your Hue & Stripe closet, for when you want something new without shopping.', 'https://www.michelleglassstyling.com/offers/Xpg8cFPP/checkout', 6),
  ('The Style Strategy Hour', 'A private hour with me on Zoom. Bring the outfits, purchases or decisions on your mind, and we will work through them together.', 'https://www.michelleglassstyling.com/offers/R4iApWm2/checkout', 7),
  ('The Front Row', 'Your year-round style advisory board: every digital program, plus quarterly one-to-one calls with me and looks styled for you after each one.', 'https://www.michelleglassstyling.com/the-front-row', 8),
  ('The Style Lab', 'Learn how to build outfits through four lenses, form, line, dimension and finish, with live calls for 90 days.', 'https://www.michelleglassstyling.com/style-lab', 9),
  ('The Style Expansion', 'Six months of deeper learning and coaching on specific topics, from where to invest to accessorizing, in small live calls on Zoom.', 'https://www.michelleglassstyling.com/style-expansion', 10),
  ('Elevae Activated', 'A year of ongoing support, where you bring your everyday style and life questions to me on monthly live calls.', 'https://www.michelleglassstyling.com/elevae-activated', 11)
) AS seed(name, description, url, position)
WHERE NOT EXISTS (SELECT 1 FROM offers);

-- Documents Michelle shares with one client: an uploaded file or a link, such as her Style Bible.
CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  url TEXT,
  filename TEXT,
  mime TEXT,
  data BYTEA,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_client ON documents (client_id, created_at DESC);

-- What a client does in The Lounge, for Michelle's eyes only: one 'visit' a day, documents opened,
-- offers tapped, friends who opened her referral link. Michelle's own previews are never recorded.
CREATE TABLE IF NOT EXISTS activity (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  detail TEXT,
  day DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS activity_one_visit_a_day ON activity (client_id, day) WHERE kind = 'visit';
CREATE INDEX IF NOT EXISTS activity_client ON activity (client_id, created_at DESC);

-- A Front Row quarter's shop, or an Update: her call, Michelle's picks (a review_picks request),
-- the order, then her try-on about a week later. Calls and try-ons fill in from the calendar.
CREATE TABLE IF NOT EXISTS shops (
  id SERIAL PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  program TEXT NOT NULL,
  quarter INTEGER,
  call_done_on DATE,
  request_id INTEGER REFERENCES requests(id) ON DELETE SET NULL,
  ordered_at TIMESTAMPTZ,
  tryon_done_on DATE,
  tryon_email_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shops_client ON shops (client_id);
ALTER TABLE clients ADD COLUMN IF NOT EXISTS front_row_since DATE;
ALTER TABLE shops ADD COLUMN IF NOT EXISTS past_year BOOLEAN NOT NULL DEFAULT false;
DROP INDEX IF EXISTS shops_one_per_quarter;
-- One shop per quarter in her current Front Row year. A renewal moves last year's shops to past_year.
CREATE UNIQUE INDEX IF NOT EXISTS shops_one_per_quarter_v2 ON shops (client_id, quarter) WHERE program = 'front_row' AND NOT past_year;

-- Purchases Kajabi sent through Zapier, so each one is handled once, and what The Lounge did.
CREATE TABLE IF NOT EXISTS kajabi_purchases (
  key TEXT PRIMARY KEY,
  email TEXT,
  name TEXT,
  offer TEXT,
  result TEXT,
  client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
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
