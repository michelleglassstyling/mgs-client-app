// The address The Lounge uses in links (referral links, emails).
// - Opened on Michelle's own domain (thelounge.michelleglassstyling.com): links use that address.
// - Opened anywhere else: APP_URL, unless APP_URL is empty or still the old Railway address, in which
//   case links use The Lounge's home address. Only her own domain is trusted from the request, so
//   nobody can slip a different address into a sign-in email.
const HOME = 'https://thelounge.michelleglassstyling.com';
const OWN_DOMAIN = /(^|\.)michelleglassstyling\.com$/i;
const RAILWAY = /\.railway\.app$/i;
const isLocal = (host) => /^(localhost|127\.|\[::1\])/.test(host);
function baseUrl(req) {
  const host = String(req.get('host') || '').toLowerCase();
  const name = host.split(':')[0];
  if (OWN_DOMAIN.test(name)) return `https://${host}`;
  const env = (process.env.APP_URL || '').replace(/\/+$/, '');
  if (env && !RAILWAY.test(env.replace(/^https?:\/\//i, '').split(/[/:]/)[0])) return env;
  if (isLocal(name)) return env || `${req.protocol}://${host}`;
  return HOME;
}
// Anyone who opens the old Railway address is sent to The Lounge's home address, so every page,
// link and home-screen icon uses thelounge.michelleglassstyling.com.
function toHomeAddress(req, res, next) {
  const name = String(req.hostname || '').toLowerCase();
  if (RAILWAY.test(name) && (req.method === 'GET' || req.method === 'HEAD') && req.path !== '/health') {
    return res.redirect(302, HOME + req.originalUrl);
  }
  next();
}
// For emails sent on a schedule (no visitor to look at).
function appUrl() {
  const env = (process.env.APP_URL || '').replace(/\/+$/, '');
  return env && !RAILWAY.test(env.replace(/^https?:\/\//i, '').split(/[/:]/)[0]) ? env : HOME;
}
module.exports = { baseUrl, toHomeAddress, appUrl, HOME };
