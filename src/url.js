// The address The Lounge uses in links (referral links, emails). When someone opens the app on
// Michelle's own domain (thelounge.michelleglassstyling.com), links use that address, even if
// APP_URL in Railway still holds an older one. Other addresses fall back to APP_URL. Only her own
// domain is trusted from the request, so nobody can slip a different address into a sign-in email.
const OWN_DOMAIN = /(^|\.)michelleglassstyling\.com$/i;
function baseUrl(req) {
  const host = String(req.get('host') || '').toLowerCase();
  if (OWN_DOMAIN.test(host.split(':')[0])) return `https://${host}`;
  return (process.env.APP_URL || '').replace(/\/+$/, '') || `${req.protocol}://${host}`;
}
module.exports = { baseUrl };
