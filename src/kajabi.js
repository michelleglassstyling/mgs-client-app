// Kajabi purchases, sent by Zapier the moment someone buys. The Lounge matches the buyer by email
// and, for Michelle's 1:1 packages, does what she would otherwise do by hand: adds a new client and
// sends her invitation, starts a renewed year, moves a graduate into The Evolution, or starts
// The Update. Michelle gets one short email saying what happened. Anything else a client buys is
// noted on her activity.
const crypto = require('crypto');
const db = require('./db');
const R = require('./rules');
const activity = require('./activity');
const { notifyMichelle } = require('./email');
const { sendSignInLink } = require('./auth');
const { appUrl } = require('./url');

const pick = (body, keys) => {
  for (const k of keys) {
    const v = body[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
};

// Zapier field names vary a little, so take the common ones.
function readPurchase(body) {
  const b = body || {};
  const email = pick(b, ['email', 'member_email', 'contact_email', 'customer_email']).toLowerCase();
  const first = pick(b, ['first_name', 'member_first_name']);
  const last = pick(b, ['last_name', 'member_last_name']);
  const name = pick(b, ['name', 'member_name', 'full_name']) || [first, last].filter(Boolean).join(' ');
  const offer = pick(b, ['offer', 'offer_title', 'offer_name', 'title']);
  const id = pick(b, ['purchase_id', 'id', 'order_id', 'transaction_id']);
  const key = id ? `kajabi:${id}` : `kajabi:${crypto.createHash('sha256').update(`${email}|${offer}|${R.today()}`).digest('hex').slice(0, 32)}`;
  return { email, name: name || email.split('@')[0], offer, key };
}

const TITLE = { transformation: 'The Transformation', evolution_sd: 'The Evolution', evolution_grad: 'The Evolution', front_row: 'The Front Row', refinement: 'The Style Refinement' };
const YEAR = { front_row: 'Front Row', evolution_sd: 'Evolution', evolution_grad: 'Evolution' };
const first = (n) => String(n || '').trim().split(/\s+/)[0];

async function handle(body) {
  const p = readPurchase(body);
  if (!p.email || !p.email.includes('@') || !p.offer) return { ok: false, result: 'Missing the buyer\'s email or the offer title' };
  const { rowCount } = await db.q('INSERT INTO kajabi_purchases (key, email, name, offer) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [p.key, p.email, p.name, p.offer]);
  if (!rowCount) return { ok: true, result: 'Already handled' };

  const t = R.today();
  let client = await db.clientByEmail(p.email);
  const plan = R.kajabiPlan(R.kajabiPackage(p.offer), client, t);
  let result = '';
  let mail = null;
  const who = client ? client.name : p.name;

  if (plan.action === 'new') {
    const end = R.isYearLong(plan.level) ? R.addMonths(plan.start, 12) : null;
    const { rows: [row] } = await db.q("INSERT INTO clients (name,email,level,start_date,end_date,payment_status,show_evolution,show_voxer) VALUES ($1,$2,$3,$4,$5,'active',true,true) RETURNING *",
      [p.name, p.email, plan.level, plan.start, end]);
    client = row;
    await sendSignInLink(p.email, appUrl(), { invite: true });
    result = `Added her to ${TITLE[plan.level]} and sent her invitation`;
    mail = `${p.name} (${p.email}) bought ${p.offer}.\n\nShe is in The Lounge now as ${TITLE[plan.level]}, starting ${R.prettyShort(plan.start)}, and her invitation to The Lounge is on its way to her.\n\nWhen you have a minute: add her Hue & Stripe link on her page, and send her your personal note and the client guide.`;
  } else if (plan.action === 'change' || plan.action === 'renew') {
    const end = R.isYearLong(plan.level) ? R.addMonths(plan.start, 12) : null;
    await db.q("UPDATE clients SET level=$2, start_date=$3, end_date=$4, payment_status='active' WHERE id=$1", [client.id, plan.level, plan.start, end]);
    if (R.kindOf({ level: plan.level }) === 'front_row') {
      await db.q('UPDATE clients SET front_row_since=COALESCE(front_row_since, $2) WHERE id=$1', [client.id, client.level === 'front_row' ? client.start_date : null]);
      await db.q("UPDATE shops SET past_year=true WHERE client_id=$1 AND program='front_row'", [client.id]);
    }
    const span = end ? `${R.prettyShort(plan.start)} to ${R.prettyShort(end)}` : `from ${R.prettyShort(plan.start)}`;
    result = plan.action === 'renew' ? `Renewed: her new year runs ${span}` : `Moved to ${TITLE[plan.level]}, ${span}`;
    mail = plan.action === 'renew'
      ? `${who} renewed! She bought ${p.offer}, and her new ${YEAR[plan.level] || ''} year in The Lounge runs ${span}. Nothing for you to do.`
      : `${who} bought ${p.offer}. Her app now shows ${TITLE[plan.level]}, ${span}. She signs in the same way as before.`;
  } else if (plan.action === 'update') {
    const { rows } = await db.q("SELECT 1 FROM shops WHERE client_id=$1 AND program='update' AND (tryon_done_on IS NULL AND created_at > now() - interval '90 days')", [client.id]);
    if (rows.length) {
      result = 'She already has an Update open, so nothing changed';
    } else {
      await db.q("INSERT INTO shops (client_id, program) VALUES ($1,'update')", [client.id]);
      result = 'Started The Update in her app';
      mail = `${who} bought ${p.offer}. Her Update is started in The Lounge. Next step: book your 30-minute intake call on your calendar with her as a guest.`;
    }
  } else if (plan.action === 'tell') {
    result = plan.why === 'not_in_lounge' ? 'Not in The Lounge yet, so nothing changed'
      : plan.why === 'too_early' ? 'Renewed early, so her dates did not change'
        : 'She is in another package right now, so nothing changed';
    mail = plan.why === 'not_in_lounge'
      ? `${p.name} (${p.email}) bought ${p.offer}, but she is not in The Lounge yet. Add her as a past client with the package she finished, then click "She bought The Update: start it in her app" on her page.`
      : plan.why === 'too_early'
        ? `${who} bought ${p.offer} more than 30 days before her year ends. Her dates stay as they are, and in her last 30 days you can click "She renewed: start her next year" on her page.`
        : `${who} bought ${p.offer} while ${first(who)}'s current package is still running, so The Lounge left her as she is. If she should move to ${TITLE[plan.level] || 'the new package'} now, change her Package on her page.`;
  } else if (plan.action === 'note') {
    result = 'Noted on her activity';
  } else {
    result = 'Not a client in The Lounge, so nothing to do';
  }

  if (client) await activity.record(client.id, 'purchase', p.offer);
  await db.q('UPDATE kajabi_purchases SET result=$2, client_id=$3, name=$4 WHERE key=$1', [p.key, result, client ? client.id : null, client ? client.name : p.name]);
  if (mail) {
    try { await notifyMichelle(`The Lounge: ${who} bought ${p.offer}`, `${mail}\n\nThe Lounge`); } catch (err) { console.error(`Purchase email not sent: ${err.message}`); }
  }
  return { ok: true, result };
}

async function recent(limit = 10) {
  const { rows } = await db.q('SELECT name, email, offer, result, created_at FROM kajabi_purchases ORDER BY created_at DESC LIMIT $1', [limit]);
  return rows;
}

module.exports = { handle, readPurchase, recent };
