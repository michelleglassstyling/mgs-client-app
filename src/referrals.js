// Referrals: each client has a personal link (/r/<code>). A friend who opens it leaves her
// name and email and books a free 15-minute Style Possibilities call. When that friend starts
// The Transformation or The Evolution, the client earns an Outfit Refresh (8 looks, $245 value).
const crypto = require('crypto');
const db = require('./db');
const { send, notifyMichelle } = require('./email');

const REWARD = 'Outfit Refresh';

// Words and links Michelle can change on her Settings page.
const SETTING_DEFAULTS = {
  call_url: 'https://calendly.com/michelleglassstyling/styleconsultation',
  intro: "I'm Michelle Glass, a personal stylist, and I start every client with the closet she already owns.",
  transformation_text: 'About a month of one-to-one styling with me: color analysis and body shape, a closet session, one shop, 20 styled looks, your mood board, your personal wardrobe bible, and Voxer access while we work together.',
  transformation_url: 'https://www.michelleglassstyling.com/the_transformation',
  evolution_text: 'A full year of styling with me: seasonal shops in spring and fall, closet edits, four mini shops, two Occasion Stylings, quarterly look-ahead calls, and Voxer on weekdays all year.',
  evolution_url: 'https://www.michelleglassstyling.com/evolution',
  spring_start: '03-01',
  spring_end: '04-30',
  fall_start: '09-01',
  fall_end: '10-31',
  seasonal_shop_url: 'https://www.michelleglassstyling.com/update',
  season_emails: 'off',
  priority_on: 'off',
  spring_evolution_start: '',
  spring_front_row_start: '',
  fall_evolution_start: '',
  fall_front_row_start: '',
  renew_url: '',
  front_row_whatsapp_url: 'https://chat.whatsapp.com/IWXbM02QNV88v8Q9g9wdwQ',
  front_row_call_url: 'https://us06web.zoom.us/j/83599276581?pwd=7QtRg0FyuAuwo5TOYAGBZx5TdhA4Cu.1',
  front_row_private_hour_url: 'https://calendly.com/michelleglassstyling/the-front-row-your-private-hour',
  front_row_tryon_url: 'https://calendly.com/michelleglassstyling/the-front-row-virtual-try-on',
  front_row_renew_url: 'https://www.michelleglassstyling.com/offers/fBZw4WX9/checkout',
  front_row_call_changes: '',
  update_intake_url: '',
  update_tryon_url: '',
  start_front_row: "Welcome to The Front Row! Your whole year with me lives on this page: your private hour each quarter, your shops and try-ons, and the date of our next Front Row call. As we book each session, it shows up under Sessions too.",
  library_url: 'https://www.michelleglassstyling.com/login',
  start_refinement: "Welcome! I'm so glad we're doing this together. We start with your style development: your colors, your body shape and your Style Code. Then we meet in your closet, and I style 10 looks for you in your digital closet. As we book each session, it shows up under Sessions with the date, time and place, and your progress fills in on this page.",
  start_transformation: "Welcome! I'm so glad we're doing this together. Before our closet session, please send the photos I asked for in your welcome email, because they help me prepare your body shape and style code work. As we book each session, it appears under Sessions with the date, time and place. Your progress fills in on this page as we go, and your Style Bible arrives at the end.",
  start_evolution: "Welcome to your Evolution year! Everything included in your year is under My Year, where you can also request a mini shop or an Occasion Styling whenever you need one. Your sessions appear under Sessions as we book them, and I'll let you know here when each seasonal shop window opens.",
  anniversary_emails: 'off',
  review_url: 'https://g.page/r/CYOZ5G4mlG0QEAI/review',
  after_offer_on: 'off',
  after_offer_match: '',
  after_offer_title: '',
  after_offer_text: '',
  after_offer_url: '',
  after_offer_code: '',
  after_offer_days: '7',
};

async function getSettings() {
  const { rows } = await db.q('SELECT key, value FROM settings');
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const out = {};
  for (const k of Object.keys(SETTING_DEFAULTS)) out[k] = saved[k] != null && saved[k] !== '' ? saved[k] : SETTING_DEFAULTS[k];
  return out;
}

async function saveSettings(values) {
  for (const k of Object.keys(SETTING_DEFAULTS)) {
    if (!(k in values)) continue;
    await db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, String(values[k] || '').trim()]);
  }
}

// Letters and numbers that are hard to mix up when read aloud.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newCode() {
  return Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
}

async function ensureRefCode(client) {
  if (client.ref_code) return client.ref_code;
  for (let i = 0; i < 5; i += 1) {
    const code = newCode();
    const { rows } = await db.q('UPDATE clients SET ref_code=$1 WHERE id=$2 AND ref_code IS NULL RETURNING ref_code', [code, client.id])
      .catch((err) => (err.code === '23505' ? { rows: [] } : Promise.reject(err)));
    if (rows.length) return (client.ref_code = rows[0].ref_code);
    const fresh = await db.clientById(client.id);
    if (fresh && fresh.ref_code) return (client.ref_code = fresh.ref_code);
  }
  throw new Error('Could not make a referral code');
}

async function referrerByCode(code) {
  const { rows } = await db.q('SELECT * FROM clients WHERE ref_code=$1', [String(code || '').toLowerCase()]);
  return rows[0] || null;
}

async function recordInterest(referrer, name, email) {
  const e = String(email || '').trim().toLowerCase();
  if (e === String(referrer.email).toLowerCase()) return null;
  const { rows: existing } = await db.q('SELECT id FROM referrals WHERE referrer_id=$1 AND lower(friend_email)=$2', [referrer.id, e]);
  if (existing.length) return existing[0].id;
  const { rows } = await db.q('INSERT INTO referrals (referrer_id, friend_name, friend_email) VALUES ($1,$2,$3) RETURNING id', [referrer.id, name, e]);
  notifyMichelle(`New referral from ${referrer.name}`,
    `${name} (${e}) opened ${referrer.name}'s referral link and is choosing a time for a 15-minute Style Possibilities call.\n\nWhen she starts The Transformation or The Evolution, add her as a client with the same email (or choose ${referrer.name} under "Referred by"), and the app will credit ${referrer.name.split(' ')[0]}'s Outfit Refresh.`);
  return rows[0].id;
}

// Called when Michelle adds a new client. Finds who sent her (by email, or the referrer Michelle
// chose), marks the referral, and lets the referrer know her Outfit Refresh is earned.
async function creditNewClient(newClient, chosenReferrerId) {
  const email = String(newClient.email).toLowerCase();
  let ref = null;
  const { rows: byEmail } = await db.q(
    "SELECT * FROM referrals WHERE lower(friend_email)=$1 AND status='interested' ORDER BY (referrer_id = $2) DESC, created_at LIMIT 1",
    [email, chosenReferrerId || 0]);
  if (byEmail.length) ref = byEmail[0];
  else if (chosenReferrerId && Number(chosenReferrerId) !== newClient.id) {
    const { rows } = await db.q('INSERT INTO referrals (referrer_id, friend_name, friend_email) VALUES ($1,$2,$3) RETURNING *', [chosenReferrerId, newClient.name, email]);
    ref = rows[0];
  }
  if (!ref) return null;
  await db.q("UPDATE referrals SET status='client', friend_client_id=$1, reward='earned', earned_at=now() WHERE id=$2", [newClient.id, ref.id]);
  const referrer = await db.clientById(ref.referrer_id);
  if (referrer) {
    send({
      to: referrer.email,
      subject: 'Your Outfit Refresh is earned',
      text: `Hi ${referrer.name.split(' ')[0]},\n\n${newClient.name.split(' ')[0]} just started working with me, and she came from your referral, so you have earned an Outfit Refresh. I will style 8 new looks for you in your Hue & Stripe closet and let you know as soon as they are ready.\n\nThank you for sending her my way.\n\nWith love,\nMichelle`,
    });
  }
  return referrer;
}

async function referralsBy(clientId) {
  const { rows } = await db.q('SELECT * FROM referrals WHERE referrer_id=$1 ORDER BY created_at DESC', [clientId]);
  return rows;
}

async function markDelivered(referralId) {
  await db.q("UPDATE referrals SET reward='delivered', delivered_at=now() WHERE id=$1 AND reward='earned'", [referralId]);
}

module.exports = { REWARD, SETTING_DEFAULTS, getSettings, saveSettings, ensureRefCode, referrerByCode, recordInterest, creditNewClient, referralsBy, markDelivered };
