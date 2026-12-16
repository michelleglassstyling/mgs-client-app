// Page layout and small HTML helpers. Every value from the database goes through esc().

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SCROLL = `<svg class="orn" viewBox="0 0 150 18" aria-hidden="true"><g fill="none" stroke="#D4AF37" stroke-width="1.1"><path d="M75 3l5 6-5 6-5-6z"/><path d="M69 9H40C30 9 25 3 30 1.5 34 .5 36 5 32 6M81 9h29c10 0 15-6 10-7.5-4-1-6 3.5-2 4.5"/><path d="M68 9c-4-5-10-5-12-1M68 9c-4 5-10 5-12 1M82 9c4-5 10-5 12-1M82 9c4 5 10 5 12 1"/><path d="M20 9h6M124 9h6"/></g><circle cx="75" cy="9" r="1.3" fill="#D4AF37"/></svg>`;

function layout({ title, body, user, admin = false, wide = false }) {
  const nav = user && user.email
    ? `<nav class="topnav">${user.isAdmin ? `<a href="/admin">Admin</a>` : ''}${user.member ? `<a href="/">My app</a>` : ''}<form method="post" action="/signout"><button class="linkbtn">Sign out</button></form></nav>`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} · Michelle Glass Styling</title>
<meta name="theme-color" content="#FAF7F2">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon.svg">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="MGS">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,700;1,400&family=Playfair+Display:ital@0;1&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/style.css">
</head>
<body class="${admin ? 'admin' : ''}">
<header class="top"><a class="brand" href="/">Michelle Glass Styling</a>${SCROLL}${nav}</header>
<main class="${wide ? 'wide' : ''}">${body}</main>
</body>
</html>`;
}

const sec = (t) => `<h2 class="sec"><span>${esc(t)}</span></h2>`;
const flash = (msg, kind = 'ok') => (msg ? `<div class="flash ${kind}">${esc(msg)}</div>` : '');

// "Tuesday, January 12 at 2:00 PM EST" in the app's time zone.
function sessionWhen(start) {
  const tz = process.env.APP_TIMEZONE || 'America/New_York';
  const day = start.toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' });
  const time = start.toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return `${day} at ${time}`;
}
const isWardrobe = (title) => /wardrobe/i.test(String(title || ''));

// "About 3 hours, in person" or "About 1 hour on Zoom".
function sessionHow(x) {
  const R = require('./rules');
  const length = R.prettyLength(R.sessionMinutes(x.title, x.inPerson, (x.end - x.start) / 60000));
  let where = '';
  if (x.inPerson) where = 'in person';
  else if (/zoom\.us/i.test(x.link)) where = 'on Zoom';
  else if (/meet\.google/i.test(x.link)) where = 'on Google Meet';
  else if (x.link) where = 'online';
  if (length && where) return `About ${length}, ${where}`;
  if (length) return `About ${length}`;
  return where ? where[0].toUpperCase() + where.slice(1) : '';
}

module.exports = { sessionWhen, sessionHow, isWardrobe, esc, layout, sec, flash };
