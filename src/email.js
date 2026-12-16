const nodemailer = require('nodemailer');

// How email goes out, in order of preference:
// 1. Resend (RESEND_API_KEY). Works on every Railway plan, because it sends over HTTPS.
// 2. SMTP (SMTP_HOST etc). Railway blocks outgoing SMTP on its Trial and Hobby plans.
// 3. Neither set: the email is printed to the server log instead, which is handy for testing.
//
// send() never makes a page wait. It starts delivery in the background and returns right away,
// and every delivery gives up after 15 seconds.

const TIMEOUT_MS = 15000;

let transport = null;
if (!process.env.RESEND_API_KEY && process.env.SMTP_HOST) {
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_PORT || 465) === '465',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: TIMEOUT_MS,
  });
}

const FROM = () => process.env.EMAIL_FROM || process.env.SMTP_USER || 'Michelle Glass Styling <onboarding@resend.dev>';

async function deliver({ to, subject, text }) {
  if (process.env.RESEND_API_KEY) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM(), to: [to], subject, text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Resend said ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return;
  }
  if (transport) {
    await transport.sendMail({ from: FROM(), to, subject, text });
    return;
  }
  console.log(`\n[email not sent: no email settings]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
}

function send(msg) {
  if (!msg || !msg.to) return Promise.resolve();
  deliver(msg)
    .then(() => { if (process.env.RESEND_API_KEY || transport) console.log(`Email sent to ${msg.to}: ${msg.subject}`); })
    .catch((err) => console.error(`Email failed (to ${msg.to}, "${msg.subject}"): ${err.message}`));
  return Promise.resolve();
}

function notifyMichelle(subject, text) {
  const to = process.env.NOTIFY_EMAIL || (process.env.ADMIN_EMAILS || '').split(',')[0].trim();
  return send({ to, subject, text });
}

module.exports = { send, notifyMichelle, deliver };
