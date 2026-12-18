const crypto = require('crypto');
const { q, clientByEmail, clientById } = require('./db');
const { send } = require('./email');

const COOKIE = 'mgs_session';
const VIEW_COOKIE = 'mgs_view'; // Michelle looking at a client's app as the client sees it
const VIEW_HOURS = 2;
const SESSION_DAYS = 120;
const LINK_MINUTES = 30;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s && process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET is required');
  return s || 'dev-only-secret';
}
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
const sign = (v) => crypto.createHmac('sha256', secret()).update(v).digest('hex');

function adminEmails() {
  return (process.env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}
function isAdminEmail(email) {
  return adminEmails().includes(String(email || '').toLowerCase());
}

function readCookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])
  );
}

function setSession(res, email) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  const payload = Buffer.from(JSON.stringify({ email, exp })).toString('base64url');
  const value = `${payload}.${sign(payload)}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}
function clearSession(res) {
  res.setHeader('Set-Cookie', [`${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`, `${VIEW_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`]);
}
function setView(res, clientId) {
  const payload = `${Number(clientId)}:${Date.now() + VIEW_HOURS * 3600000}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${VIEW_COOKIE}=${payload}.${sign('view:' + payload)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${VIEW_HOURS * 3600}${secure}`);
}
function clearView(res) {
  res.setHeader('Set-Cookie', `${VIEW_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}
function readView(raw) {
  if (!raw || !raw.includes('.')) return null;
  const [payload, sig] = raw.split('.');
  const good = Buffer.from(sign('view:' + payload));
  if (!sig || Buffer.from(sig).length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), good)) return null;
  const [id, exp] = payload.split(':').map(Number);
  return exp > Date.now() ? id : null;
}

// Loads req.email, req.member (the signed-in client) and req.isAdmin from the session cookie.
// Never name it req.client: Node already uses req.client for the network connection, so it is always set.
async function loadUser(req, res, next) {
  try {
    const raw = readCookies(req)[COOKIE];
    if (raw && raw.includes('.')) {
      const [payload, sig] = raw.split('.');
      const good = Buffer.from(sign(payload));
      if (sig && Buffer.from(sig).length === good.length && crypto.timingSafeEqual(Buffer.from(sig), good)) {
        const { email, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
        if (exp > Date.now()) {
          req.email = email;
          req.isAdmin = isAdminEmail(email);
          req.member = await clientByEmail(email);
          const viewId = req.isAdmin ? readView(readCookies(req)[VIEW_COOKIE]) : null;
          if (viewId) {
            const viewed = await clientById(viewId);
            if (viewed) { req.member = viewed; req.previewing = true; }
          }
        }
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

const recent = new Map();
async function sendSignInLink(email, baseUrl, { invite = false } = {}) {
  email = String(email || '').trim().toLowerCase();
  if (!email) return;
  const known = isAdminEmail(email) || (await clientByEmail(email));
  if (!known) return; // same response either way, so nobody can test which emails are clients
  const last = recent.get(email) || 0;
  if (!invite && Date.now() - last < 60000) return;
  recent.set(email, Date.now());
  const token = crypto.randomBytes(32).toString('base64url');
  await q("INSERT INTO login_tokens (token_hash, email, expires_at) VALUES ($1,$2, now() + interval '1 minute' * $3)", [sha(token), email, invite ? 60 * 24 * 7 : LINK_MINUTES]);
  const link = `${baseUrl}/auth?token=${token}`;
  if (invite) {
    await send({
      to: email,
      subject: 'Welcome to The Lounge',
      text: `Hi there,\n\nThe Lounge, your private client app with me, is ready for you. Tap the link below to sign in. It works for 7 days.\n\n${link}\n\nPlease use this same email for your Hue & Stripe closet and your Kajabi account, so everything stays connected.\n\nOnce you're in, add The Lounge to your phone's home screen so it's always one tap away.\n\nWith love,\nMichelle`,
    });
  } else {
    await send({
      to: email,
      subject: 'Your sign-in link for The Lounge',
      text: `Here is your sign-in link for The Lounge. It works for the next ${LINK_MINUTES} minutes.\n\n${link}\n\nIf you didn't ask for this, you can ignore this email.`,
    });
  }
}

async function useToken(token) {
  if (!token) return null;
  const { rows } = await q('UPDATE login_tokens SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now() RETURNING email', [sha(String(token))]);
  return rows[0] ? rows[0].email : null;
}

// A private address for Michelle's to-do calendar feed. Changing SESSION_SECRET changes it.
const feedToken = () => sign('calendar-feed').slice(0, 40);
const hookToken = () => sign('kajabi-purchases').slice(0, 40);

module.exports = { feedToken, hookToken, loadUser, setSession, clearSession, setView, clearView, sendSignInLink, useToken, isAdminEmail };
