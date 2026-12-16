const nodemailer = require('nodemailer');

// Sends through any SMTP account (for example Google Workspace with an app password).
// With no SMTP settings, emails are printed to the server log instead, which is handy for testing.
let transport = null;
if (process.env.SMTP_HOST) {
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_PORT || 465) === '465',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

const FROM = () => process.env.EMAIL_FROM || process.env.SMTP_USER || 'Michelle Glass Styling <no-reply@example.com>';

async function send({ to, subject, text }) {
  if (!to) return;
  if (!transport) {
    console.log(`\n[email not sent: no SMTP settings]\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
    return;
  }
  try {
    await transport.sendMail({ from: FROM(), to, subject, text });
  } catch (err) {
    console.error('Email failed:', err.message);
  }
}

function notifyMichelle(subject, text) {
  const to = process.env.NOTIFY_EMAIL || (process.env.ADMIN_EMAILS || '').split(',')[0];
  return send({ to, subject, text });
}

module.exports = { send, notifyMichelle };
