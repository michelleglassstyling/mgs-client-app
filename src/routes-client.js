const express = require('express');
const R = require('./rules');
const db = require('./db');
const { layout, esc, sec, flash, sessionWhen, sessionHow, isWardrobe } = require('./views');
const calendar = require('./calendar');
const usage = require('./usage');
const referrals = require('./referrals');
const seasonal = require('./seasonal');
const { sendSignInLink, useToken, setSession, clearSession, feedToken } = require('./auth');
const { notifyMichelle } = require('./email');

const router = express.Router();
const voxer = () => process.env.VOXER_URL || 'https://web.voxer.com';
const { baseUrl } = require('./url');
const activity = require('./activity');
const shops = require('./shops');
const first = (name) => String(name || '').trim().split(/\s+/)[0];

function voxerBtn(label = 'Message me on Voxer', cls = 'btn ghost') {
  return `<a class="${cls}" href="${esc(voxer())}" target="_blank" rel="noopener">${esc(label)}</a>`;
}
// After her wardrobe appointment, a Transformation client sees how long Voxer stays open.
function voxerLine(c) {
  const until = R.voxerUntil(c);
  if (!c.bible_on || !until || !R.isGraduate(c, R.today()) || !R.voxerOpen(c, R.today()) || R.nextSteps(c, R.today()).evolution) return '';
  return `<p class="small center">Voxer is open for you through ${esc(R.pretty(until))}.</p>`;
}
async function libraryLine() {
  const set = await referrals.getSettings();
  return set.library_url ? `<p class="library center">Own any of my courses or products? <a href="${esc(set.library_url)}" target="_blank" rel="noopener">Log in here</a>.</p>` : '';
}
function hueBtn(client, label = 'Take me to My Closet') {
  const url = client.hue_url || process.env.HUE_URL || '';
  return url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>` : '';
}

function whatsappBtn(set, cls = 'btn ghost') {
  return set.front_row_whatsapp_url ? `<a class="${cls}" href="${esc(set.front_row_whatsapp_url)}" target="_blank" rel="noopener">Open our WhatsApp group</a>` : '';
}
// How she reaches Michelle about a time change, by package.
const reachLine = (c) => (R.kindOf(c) === 'front_row' ? 'message me on WhatsApp' : R.voxerOpen(c, R.today()) ? 'send me a Voxer' : 'reply to any of my emails');

// ---------- The Front Row and The Update ----------
const SHOP_TEXT = {
  front_row: { call: 'private hour', after: "After we talk, I'll shop about 5 pieces for you and style 5 looks around them." },
  update: { call: 'intake call', after: "After we talk, I'll head out and shop for your season." },
};
function shopCard(c, s, set, q) {
  const program = s.program;
  const eyebrow = program === 'front_row' ? `Quarter ${s.quarter || (q && q.n)}` : 'The Update';
  const card = (h2, p, btn = '') => `<section class="card lux nudge shop"><p class="eyebrow">${esc(eyebrow)}</p><h2>${h2}</h2><p>${p}</p>${btn ? `<div class="actions">${btn}</div>` : ''}</section>`;
  const link = (url, label) => (url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>` : '');
  const t = SHOP_TEXT[program];
  if (s.stage === 'call') {
    const next = shops.booked(c, (title) => R.isShopCall(program, title));
    if (next) return card(`Your ${t.call} is booked`, `We meet ${esc(sessionWhen(next.start))}. ${t.after}`);
    if (program === 'front_row') {
      return card('Book your private hour', `This quarter runs from ${esc(R.prettyShort(q.from))} to ${esc(R.prettyShort(q.to))}. Pick a time for your private hour with me. ${t.after}`,
        link(set.front_row_private_hour_url, 'Book my private hour'));
    }
    return set.update_intake_url
      ? card('Book your intake call', `Your Update starts with a 30-minute intake call about the season ahead. ${t.after}`, link(set.update_intake_url, 'Book my intake call'))
      : card('Your intake call is next', `Your Update starts with a 30-minute intake call about the season ahead. I'll send you a time, and once we're on the calendar, it shows up right here.`);
  }
  if (s.stage === 'shopping') {
    return card("I'm shopping for you", "Your picks will be in your closet soon. I'll email you the moment they're ready, and you'll have 24 hours to choose.");
  }
  if (s.stage === 'on_the_way') {
    return card('Your pieces are on the way', `Your order is in. On ${esc(R.pretty(R.tryOnOpens(s).toLocaleDateString('en-CA', { timeZone: process.env.APP_TIMEZONE || 'America/New_York' })))}, a button shows up right here so you can book your virtual try-on, and we'll style everything on you together.`);
  }
  if (s.stage === 'tryon') {
    const next = shops.booked(c, R.isTryOn);
    if (next) return card('Your try-on is booked', `We meet ${esc(sessionWhen(next.start))}. Have your new pieces nearby, and set up your phone or laptop where I can see you head to toe.`);
    const url = program === 'front_row' ? set.front_row_tryon_url : set.update_tryon_url;
    return url
      ? card('Time for your try-on', "Your pieces should be with you by now. Book your virtual try-on, and we'll put everything on you and style it together. Anything that doesn't work for you, you mail back yourself.", link(url, 'Book my try-on'))
      : card('Time for your try-on', `Your pieces should be with you by now, so let's set up your virtual try-on. ${reachLine(c)[0].toUpperCase() + reachLine(c).slice(1)} with a few times that work for you.`);
  }
  return '';
}
// The shop cards on her Home tab: every shop still in progress, plus this Front Row quarter's
// private hour before it happens. While her picks are out, the countdown card shows instead.
async function shopsHtml(c, set) {
  const list = await shops.listFor(c);
  let html = '';
  const t = R.today();
  const q = R.kindOf(c) === 'front_row' && !R.yearEnded(c, t) ? R.currentQuarter(c, t) : null;
  for (const s of list) {
    if (s.stage === 'done' || s.stage === 'picks') continue;
    html += shopCard(c, s, set, s.quarter && !s.past_year ? R.frontRowQuarters(c)[s.quarter - 1] : null);
  }
  if (q && !list.some((s) => s.program === 'front_row' && !s.past_year && s.quarter === q.n)) html += shopCard(c, { program: 'front_row', quarter: q.n, stage: 'call' }, set, q);
  return html;
}
// Her Front Row year: the dates, her four quarters, what is included, and her buttons.
async function frontRowHtml(c, set) {
  const t = R.today();
  const list = await shops.listFor(c);
  const ended = c.end_date && t > c.end_date;
  const daysLeft = c.end_date ? Math.max(0, R.daysBetween(t, c.end_date)) : null;
  const quarters = R.frontRowQuarters(c).map((q) => {
    const s = list.find((x) => x.program === 'front_row' && !x.past_year && x.quarter === q.n);
    const state = (s && s.stage === 'done') || (ended) ? 'done' : t >= q.from && t <= q.to ? 'booked' : 'ahead';
    const note = state === 'booked' ? 'This quarter' : `${R.prettyShort(q.from)} to ${R.prettyShort(q.to)}`;
    return `<li class="${state}"><span class="mark" aria-hidden="true">${state === 'done' ? '&#10003;' : ''}</span><span>Quarter ${q.n}: private hour, shop and try-on<span class="when">${esc(note)}</span>${state === 'done' ? '<span class="sr"> (done)</span>' : ''}</span></li>`;
  }).join('');
  let html = `<section class="card lux status"><p class="eyebrow">The Front Row</p><h2>${ended ? 'Your Front Row year is complete' : 'Your Front Row year'}</h2>
    ${c.start_date ? `<p class="dates">${esc(R.prettyShort(c.start_date))} to ${esc(R.prettyShort(c.end_date))}</p>` : ''}
    ${!ended && daysLeft !== null ? `<p class="big">${daysLeft} <span>${daysLeft === 1 ? 'day' : 'days'} left in your year</span></p>` : ''}
    ${quarters ? `<ol class="journey">${quarters}</ol>` : ''}
    <details class="includes"><summary>Included in your year</summary><ul>${R.FRONT_ROW_INCLUDES.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>
  </section>`;
  html += `<div class="actions">${hueBtn(c)}${ended ? '' : whatsappBtn(set)}</div>`;
  return html;
}
// The next Front Row call, if it falls inside her year.
function frontRowCalls(c, set, count) {
  if (R.kindOf(c) !== 'front_row' || !set.front_row_call_url) return [];
  // A renewed member keeps her calls through the gap before her new year begins.
  const begin = c.front_row_since || c.start_date;
  const from = begin && begin > R.today() ? begin : R.today();
  return R.frontRowCallDates(from, count, set.front_row_call_changes)
    .filter((day) => !c.end_date || day <= c.end_date)
    .map((day) => {
      const [y, m, dd] = day.split('-').map(Number);
      const start = calendar.zonedToDate(y, m, dd, 12, 0, 'America/New_York');
      return { start, end: new Date(start.getTime() + 2 * 3600 * 1000), title: 'The Front Row call', link: set.front_row_call_url, frCall: true, day };
    });
}
function frontRowCallCard(x) {
  return `<section class="card lux nudge frcall"><p class="eyebrow">The Front Row call</p><h2>${esc(sessionWhen(x.start).replace(/ at .*/, ''))}</h2>
    <p>12 to 2pm ET on Zoom. Bring your question, and a photo if it helps me see what you mean. Every woman in the room gets her own ten minutes with me.</p>
    <div class="actions"><a class="btn" href="${esc(x.link)}" target="_blank" rel="noopener">Join the Front Row call</a></div></section>`;
}

function blockMessage(reason, client, item) {
  const label = item ? R.ITEM[item].label.toLowerCase() : '';
  const pay = process.env.PAYMENT_URL ? ` You can <a href="${esc(process.env.PAYMENT_URL)}" target="_blank" rel="noopener">update your payment method here</a>.` : '';
  switch (reason) {
    case 'paused':
      return `Your account is on a short pause while your payment method gets updated.${pay} As soon as your payment goes through, everything here opens right back up. If you need a hand, send me a message on Voxer.`;
    case 'ended':
      return `Your Evolution year ended on ${esc(R.prettyShort(client.end_date))}, so new requests are closed. I would love to hear from you, so send me a message on Voxer.`;
    case 'not_started':
      return `Your Evolution year begins on ${esc(R.prettyShort(client.start_date))}, and your request forms open that day.`;
    case 'none_left':
      return `You have used all of your ${esc(label)} for this year. Send me a message on Voxer and we will figure out the best next step together.`;
    default:
      return 'This form is part of The Evolution. Send me a message on Voxer and I will help you from there.';
  }
}

async function requireClient(req, res, next) {
  // Michelle previewing a client's app: she can look, but nothing she submits is saved.
  if (req.previewing && (req.method !== 'GET' || req.path === '/review')) {
    return res.send(layout({ title: 'Preview', user: req, body: `<section class="card lux center"><h1>This is a preview</h1><p>Nothing is sent or saved while you are viewing ${esc(first(req.member.name))}'s app.</p><a class="btn" href="/">Back to her app</a></section>` }));
  }
  if (req.member) {
    try { req.member = await usage.withMilestones(req.member); } catch (err) { return next(err); }
    if (!req.previewing && req.method === 'GET') activity.record(req.member.id, 'visit');
    return next();
  }
  if (req.isAdmin) return res.redirect('/admin');
  return res.redirect('/signin');
}

// ---------- Michelle's private to-do calendar ----------
// A calendar feed she adds to Google Calendar once ("From URL"). The long private address is the key.
const icsText = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (m) => `\\${m}`).replace(/\r?\n/g, '\\n');
const icsDay = (d) => String(d).replace(/-/g, '');
const icsTime = (d) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
router.get('/feed/:token.ics', async (req, res, next) => {
  try {
    const crypto = require('crypto');
    const want = Buffer.from(feedToken());
    const got = Buffer.from(String(req.params.token));
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.status(404).send('Not found');
    const { rows } = await db.q("SELECT r.*, c.name FROM requests r JOIN clients c ON c.id=r.client_id WHERE r.status <> 'done'");
    const stamp = icsTime(new Date());
    const ev = [];
    for (const r of rows) {
      const who = first(r.name) + ' ' + (String(r.name).trim().split(/\s+/).slice(1).join(' ').charAt(0) || '');
      if (r.status === 'picks_ready' && r.picks_ready_at) {
        const end = R.picksDeadline(r.picks_ready_at);
        ev.push(['DTSTART:' + icsTime(end), 'DTEND:' + icsTime(new Date(end.getTime() + 15 * 60000)), `SUMMARY:${icsText(`${who.trim()}: ${R.requestLabel(r)} picks deadline`)}`, `UID:mgs-picks-${r.id}@mgs-client-app`]);
      } else if (r.kind === 'mini_shop' && r.due_on) {
        const d = r.due_on instanceof Date ? r.due_on.toISOString().slice(0, 10) : String(r.due_on);
        ev.push(['DTSTART;VALUE=DATE:' + icsDay(d), 'DTEND;VALUE=DATE:' + icsDay(R.addDays(d, 1)), `SUMMARY:${icsText(`${who.trim()}: mini shop picks due`)}`, `UID:mgs-mini-${r.id}@mgs-client-app`]);
      } else if (r.kind === 'occasion' && r.details && R.isValidDate(r.details.date)) {
        const label = `Occasion Styling, ${String((R.OCCASION_TYPES[r.details.type] || {}).label || '').replace(/^An? /, '')}`;
        ev.push(['DTSTART;VALUE=DATE:' + icsDay(r.details.date), 'DTEND;VALUE=DATE:' + icsDay(R.addDays(r.details.date, 1)), `SUMMARY:${icsText(`${who.trim()}: ${label}`)}`, `UID:mgs-occasion-${r.id}@mgs-client-app`]);
      }
    }
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Michelle Glass Styling//Client App//EN', 'X-WR-CALNAME:The Lounge to-dos', 'CALSCALE:GREGORIAN',
      ...ev.flatMap((e) => ['BEGIN:VEVENT', 'DTSTAMP:' + stamp, ...e, 'TRANSP:TRANSPARENT', 'END:VEVENT']), 'END:VCALENDAR'];
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(lines.join('\r\n') + '\r\n');
  } catch (err) { next(err); }
});

// ---------- sign in ----------
router.get('/signin', (req, res) => {
  res.send(layout({
    title: 'Sign in',
    body: `<section class="card lux center">
      <h1>Welcome</h1>
      <p>Enter the email you use with me, and I will send you a link to sign in. There is no password to remember.</p>
      <form method="post" action="/signin" class="stack">
        <label>Your email<input type="email" name="email" autocomplete="email" required></label>
        <button class="btn">Send my sign-in link</button>
      </form>
      <p class="small">Please use the same email you use for Hue &amp; Stripe and Kajabi.</p>
    </section>`,
  }));
});

router.post('/signin', async (req, res, next) => {
  try {
    await sendSignInLink(req.body.email, baseUrl(req));
    res.send(layout({
      title: 'Check your email',
      body: `<section class="card lux center"><h1>Check your email</h1><p>If that email is on my client list, a sign-in link is on its way. It works for the next 30 minutes.</p><p class="small">Nothing there after a few minutes? Check your spam folder, or send me a message on Voxer.</p><a class="btn ghost" href="/signin">Try a different email</a></section>`,
    }));
  } catch (err) { next(err); }
});

// The link in the email opens this page. Signing in takes one more tap, so email
// scanners that open links automatically don't use up the link.
router.get('/auth', (req, res) => {
  res.send(layout({
    title: 'Sign in',
    body: `<section class="card lux center"><h1>Almost there</h1><p>Tap below to finish signing in.</p>
      <form method="post" action="/auth"><input type="hidden" name="token" value="${esc(req.query.token)}"><button class="btn">Finish signing in</button></form></section>`,
  }));
});

router.post('/auth', async (req, res, next) => {
  try {
    const email = await useToken(req.body.token);
    if (!email) {
      return res.send(layout({ title: 'Link expired', body: `<section class="card lux center"><h1>That link has expired</h1><p>Sign-in links only work once and only for a short time. Let me send you a fresh one.</p><a class="btn" href="/signin">Get a new link</a></section>` }));
    }
    setSession(res, email);
    const client = await db.clientByEmail(email);
    res.redirect(client ? '/' : '/admin');
  } catch (err) { next(err); }
});

router.post('/signout', (req, res) => {
  clearSession(res);
  res.redirect('/signin');
});

// ---------- home ----------
function requestStatus(r) {
  if (r.kind === 'review_picks') return r.status === 'done' ? 'Ordered.' : 'Your picks are ready in Hue &amp; Stripe.';
  if (r.kind === 'mini_shop') {
    if (r.status === 'submitted') return `I am pulling your picks. They will be in your Hue &amp; Stripe closet by ${esc(R.prettyShort(r.due_on))}.`;
    if (r.status === 'picks_ready') return 'Your picks are ready in Hue &amp; Stripe. Please put a heart on each piece you would like me to order within 24 hours.';
    return 'Ordered. Anything that does not work for you, you mail back yourself.';
  }
  if (r.status === 'done') return 'Complete.';
  return `Received. I will be in touch on Voxer about your ${r.details.type === 'event' ? 'event' : 'trip'} on ${esc(R.prettyShort(r.details.date))}.`;
}

// ---------- the client's tabs ----------
// Each tab has its own address, so the phone's back button works and each one opens fast.
async function tabsFor(c) {
  const lvl = R.LEVELS[c.level] || R.LEVELS.transformation;
  const tabs = [{ href: '/', label: 'Home' }];
  if (calendar.calendarStatus().connected) tabs.push({ href: '/sessions', label: 'Sessions' });
  if (lvl.evolution && !R.yearEnded(c, R.today())) tabs.push({ href: '/year', label: 'My Year' });
  const { rows: [d] } = await db.q('SELECT COUNT(*)::int AS n FROM documents WHERE client_id=$1', [c.id]);
  if (d.n) tabs.push({ href: '/documents', label: 'My Documents' });
  tabs.push({ href: '/refer', label: 'Refer a Friend' });
  if (R.nextSteps(c, R.today()).more) {
    const { rows: [n] } = await db.q("SELECT COUNT(*)::int AS n FROM offers WHERE active AND COALESCE(url,'') <> ''");
    if (n.n) tabs.push({ href: '/work-with-me', label: 'Work With Me' });
  }
  return tabs;
}

async function clientPage(req, res, active, title, inner) {
  const c = req.member;
  const tabs = await tabsFor(c);
  const nav = `<nav class="tabs" aria-label="Your app">${tabs.map((t) => `<a href="${t.href}"${t.href === active ? ' aria-current="page"' : ''}>${esc(t.label)}</a>`).join('')}</nav>`;
  res.send(layout({ title, user: req, body: `<h1>Hello, ${esc(first(c.name))}</h1>${nav}${inner}` }));
}

router.get('/', requireClient, async (req, res, next) => {
  try {
    const c = req.member;
    const lvl = R.LEVELS[c.level] || R.LEVELS.transformation;
    let body = await picksHtml(c);
    const set = await referrals.getSettings();
    const kind = R.kindOf(c) || 'transformation';
    if (kind === 'front_row') {
      body += await frontRowHtml(c, set);
    } else if (kind === 'refinement') {
      body += `<section class="card lux status"><p class="eyebrow">Your package</p><h2>The Style Refinement</h2>${c.start_date ? `<p class="dates">Started ${esc(R.prettyShort(c.start_date))}</p>` : ''}${refinementHtml(c)}
        <details class="includes"><summary>Included in your Style Refinement</summary><ul>${R.REFINEMENT_INCLUDES.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details></section>
        <div class="actions">${hueBtn(c)}</div>`;
    } else if (!lvl.evolution) {
      body += `<section class="card lux status"><p class="eyebrow">Your package</p><h2>${esc(lvl.title)}</h2>${await journeyHtml(c)}</section>
        <div class="actions">${hueBtn(c)}${R.voxerOpen(c, R.today()) ? voxerBtn() : ''}</div>${voxerLine(c)}`;
    } else {
      const t = R.today();
      const ended = c.end_date && t > c.end_date;
      const daysLeft = c.end_date ? Math.max(0, R.daysBetween(t, c.end_date)) : null;
      if (c.payment_status === 'paused') body += `<div class="flash warn">${blockMessage('paused', c)}</div>`;
      // About 30 days after her year ends, the year card goes away and she is treated as a past client.
      const showCard = !ended || R.daysBetween(c.end_date, t) <= R.AFTER_SERVICE_DAYS;
      if (showCard) body += `<section class="card lux status">
        <p class="eyebrow">${esc(lvl.title)}</p>
        <h2>${ended ? 'Your Evolution year is complete' : 'Your Evolution year'}</h2>
        <p class="dates">${esc(R.prettyShort(c.start_date))} to ${esc(R.prettyShort(c.end_date))}</p>
        ${ended ? '' : `<p class="big">${daysLeft} <span>${daysLeft === 1 ? 'day' : 'days'} left in your year</span></p>`}
      </section>`;
      body += `<div class="actions">${hueBtn(c)}${R.voxerOpen(c, t) ? voxerBtn() : ''}</div>`;
    }
    body += await shopsHtml(c, set);
    const t = R.today();
    if (R.startHereDue(c, t)) {
      const text = { evolution: set.start_evolution, front_row: set.start_front_row, refinement: set.start_refinement, transformation: set.start_transformation }[kind] || '';
      if (text) body += `<section class="card lux welcome"><p class="eyebrow">Start here</p><h2>Welcome, ${esc(first(c.name))}</h2><p>${esc(text)}</p></section>`;
    }
    body += await newDocsHtml(c);
    const next = await nextStepsHtml(c);
    body += next.top;
    body += await afterOfferHtml(c);
    body += await seasonalHtml(c);
    body += await anniversaryHtml(c);
    const calls = frontRowCalls(c, set, 1);
    if (calls.length && R.daysBetween(t, calls[0].day) <= 10) body += frontRowCallCard(calls[0]);
    body += await sessionsHtml(c, 1);
    body += await reviewHtml(c);
    body += homeScreenHtml();
    body += await libraryLine();
    await clientPage(req, res, '/', 'Home', body);
  } catch (err) { next(err); }
});

router.get('/sessions', requireClient, async (req, res, next) => {
  try {
    await clientPage(req, res, '/sessions', 'Your sessions', (await sessionsHtml(req.member)) || '<p class="small center">Your sessions will show up here soon.</p>');
  } catch (err) { next(err); }
});

router.get('/year', requireClient, async (req, res, next) => {
  try {
    const c = req.member;
    const lvl = R.LEVELS[c.level] || R.LEVELS.transformation;
    if (!lvl.evolution || R.yearEnded(c, R.today())) return res.redirect('/');
    const { rows: reqs } = await db.q('SELECT * FROM requests WHERE client_id=$1 ORDER BY created_at DESC LIMIT 10', [c.id]);
    const used = await usage.usedFor(c);
    const list = R.allowances(c.level, used);
    let body = sec('What you have left');
    body += `<section class="allow">${list.map((a) => `
      <div class="row">
        <div><strong>${esc(a.label)}</strong>${a.note ? `<span class="small">${esc(a.note)}</span>` : ''}</div>
        <div class="count">${a.left} of ${a.total} left</div>
        <div class="meter" aria-hidden="true"><i style="width:${a.total ? Math.round((a.used / a.total) * 100) : 0}%"></i></div>
      </div>`).join('')}
      <div class="row inc"><div><strong>Priority scheduling</strong></div><div class="count">Included</div></div>
      <div class="row inc"><div><strong>Voxer access</strong><span class="small">Weekdays until 4pm, all year</span></div><div class="count">Included</div></div>
      <p class="small">Everything in your year is yours to use by ${esc(R.prettyShort(c.end_date))}. Anything unused expires on that date.</p>
    </section>`;
    const mini = list.find((a) => a.key === 'mini_shop');
    const occ = list.find((a) => a.key === 'occasion');
    body += sec('Requests');
    body += `<div class="actions">
      <a class="btn" href="/mini-shop">Request a mini shop <span class="pill">${mini ? mini.left : 0} left</span></a>
      <a class="btn" href="/occasion">Request an Occasion Styling <span class="pill">${occ ? occ.left : 0} left</span></a>
    </div>`;
    if (reqs.length) {
      body += sec('Your recent requests');
      body += reqs.map((r) => `<div class="card req"><div class="prow"><strong>${esc(R.requestLabel(r))}</strong><span class="small">${esc(R.prettyShort(String(r.created_at.toISOString()).slice(0, 10)))}</span></div><p>${requestStatus(r)}</p></div>`).join('');
    }
    await clientPage(req, res, '/year', 'My Year', body);
  } catch (err) { next(err); }
});

router.get('/refer', requireClient, async (req, res, next) => {
  try {
    await clientPage(req, res, '/refer', 'Refer a Friend', await referralHtml(req, req.member));
  } catch (err) { next(err); }
});

router.get('/work-with-me', requireClient, async (req, res, next) => {
  try {
    const next2 = await nextStepsHtml(req.member);
    if (!next2.bottom) return res.redirect('/');
    await clientPage(req, res, '/work-with-me', 'Work With Me', next2.bottom);
  } catch (err) { next(err); }
});

// ---------- referral page for a friend (public, no sign-in) ----------
const tooMany = new Map(); // ip -> [times], a light guard against form spam
function rateLimited(ip) {
  const now = Date.now();
  const list = (tooMany.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  tooMany.set(ip, list);
  return list.length > 5;
}

function offerCard(title, text, url) {
  return `<div class="card offer"><h3>${esc(title)}</h3><p>${esc(text)}</p>${url ? `<p><a class="btn ghost sm" href="${esc(url)}" target="_blank" rel="noopener">Learn more about ${esc(title)}</a></p>` : ''}</div>`;
}

async function friendPage(req, res, referrer, error, values = {}) {
  const set = await referrals.getSettings();
  const name = first(referrer.name);
  res.send(layout({ title: `${name} thought of you`, body: `
    <section class="card lux center friend">
      <p class="eyebrow">A personal invitation</p>
      <h1>${esc(name)} thought of you</h1>
      <p>${esc(name)} works with me one-to-one, and she sent you this page because she thinks you would enjoy it too. ${esc(set.intro)}</p>
    </section>
    ${sec('Start with a 15-minute call')}
    <p>Tell me your name and email, then pick a time for a free 15-minute Style Possibilities call. I will call you, and we will talk about what you want from your style and whether we are a good match.</p>
    ${error ? `<div class="flash warn">${esc(error)}</div>` : ''}
    <form method="post" action="/r/${esc(referrer.ref_code)}" class="stack">
      <label>Your name<input name="name" required autocomplete="name" value="${esc(values.name || '')}"></label>
      <label>Your email<input name="email" type="email" required autocomplete="email" value="${esc(values.email || '')}"></label>
      <label class="hp" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label>
      <button class="btn">Choose a time for my call</button>
    </form>
    ${sec('Ways to work with me')}
    ${offerCard('The Transformation', set.transformation_text, set.transformation_url)}
    ${offerCard('The Evolution', set.evolution_text, set.evolution_url)}` }));
}

router.get('/r/:code', async (req, res, next) => {
  try {
    const referrer = await referrals.referrerByCode(req.params.code);
    if (!referrer) return res.redirect('/signin');
    // A friend opened her link (not the client herself, and not Michelle).
    if (!req.member && !req.isAdmin && !rateLimited(req.ip)) activity.record(referrer.id, 'referral_visit');
    await friendPage(req, res, referrer);
  } catch (err) { next(err); }
});

router.post('/r/:code', async (req, res, next) => {
  try {
    const referrer = await referrals.referrerByCode(req.params.code);
    if (!referrer) return res.redirect('/signin');
    const name = String(req.body.name || '').trim().slice(0, 120);
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 200);
    const set = await referrals.getSettings();
    const go = () => {
      const u = new URL(set.call_url);
      if (name) u.searchParams.set('name', name);
      if (email) u.searchParams.set('email', email);
      return res.redirect(u.toString());
    };
    if (req.body.website) return go(); // filled by a bot
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return friendPage(req, res, referrer, 'Please add your name and a full email address.', { name, email });
    if (!rateLimited(req.ip)) await referrals.recordInterest(referrer, name, email);
    return go();
  } catch (err) { next(err); }
});

// ---------- next steps after a package ----------
async function nextStepsHtml(c) {
  const steps = R.nextSteps(c, R.today());
  if (!steps.renew && !steps.evolution && !steps.more) return { top: '', bottom: '' };
  const set = await referrals.getSettings();
  let top = '';
  if (steps.renew && R.kindOf(c) === 'front_row') {
    const btn = set.front_row_renew_url
      ? `<a class="btn" href="${esc(set.front_row_renew_url)}" target="_blank" rel="noopener">Renew my seat</a>`
      : whatsappBtn(set, 'btn');
    const left = R.daysBetween(R.today(), c.end_date);
    top = `<section class="card lux nudge renew"><p class="eyebrow">Your Front Row year</p><h2>Keep your seat for another year</h2>
      <p>Your Front Row year ends on ${esc(R.pretty(c.end_date))}${left <= 14 ? `, ${left === 0 ? 'today' : left === 1 ? 'tomorrow' : `${left} days from now`}` : ''}. Renew before then and you keep your seat at the alumni rate. Your new year begins the day this one ends, so your calls, your closet and your place in the room carry straight through.</p>
      <div class="actions">${btn}</div></section>`;
  } else if (steps.renew) {
    const ended = R.today() > c.end_date;
    const btn = set.renew_url
      ? `<a class="btn" href="${esc(set.renew_url)}" target="_blank" rel="noopener">Renew The Evolution</a>`
      : ended ? `<a class="btn" href="${esc(set.call_url)}" target="_blank" rel="noopener">Book a call with me</a>` : voxerBtn('Talk to me about another year', 'btn');
    top = `<section class="card lux nudge"><p class="eyebrow">Your Evolution year</p><h2>Ready for another year together?</h2>
      <p>Your Evolution year ${ended ? 'ended' : 'ends'} on ${esc(R.pretty(c.end_date))}. If you would like to keep going, you can renew for another year.</p>
      <div class="actions">${btn}</div></section>`;
  } else if (steps.evolution) {
    const btn = set.evolution_url
      ? `<a class="btn" href="${esc(set.evolution_url)}" target="_blank" rel="noopener">Learn about The Evolution</a>`
      : `<a class="btn" href="${esc(set.call_url)}" target="_blank" rel="noopener">Book a call to talk about it</a>`;
    const until = steps.voxerUntil && c.show_voxer !== false && R.today() <= steps.voxerUntil
      ? `<p>Your Voxer access with me is open through ${esc(R.pretty(steps.voxerUntil))}. If you would like to keep me close after that, The Evolution is how we do it.</p>` : '';
    top = `<section class="card lux nudge"><p class="eyebrow">Your next step</p><h2>The Evolution</h2>
      <p>${esc(set.evolution_text)}</p>${until}<div class="actions">${btn}</div></section>`;
  }
  let bottom = '';
  if (steps.more) {
    const { rows: all } = await db.q("SELECT * FROM offers WHERE active AND COALESCE(url,'') <> '' ORDER BY position, id");
    const rows = R.orderOffers(all, R.afterServiceOrder(c, R.today()));
    if (rows.length) {
      bottom = sec('More ways to work with me') + rows.map((o) => `<div class="card offer"><h3>${esc(o.name)}</h3>${o.description ? `<p>${esc(o.description)}</p>` : ''}
        <p><a class="btn ghost sm" href="/offer/${o.id}" target="_blank" rel="noopener">Learn more about ${esc(o.name)}</a></p></div>`).join('');
    }
  }
  return { top, bottom };
}

// ---------- The Style Refinement journey ----------
function refinementHtml(c) {
  const past = calendar.calendarStatus().connected ? calendar.pastSessionsFor(c.email) : [];
  const upcoming = calendar.calendarStatus().connected ? calendar.sessionsFor(c.email) : [];
  const steps = R.refinementJourney(past, upcoming, Boolean(c.end_date) && c.end_date <= R.today());
  return journeyList(steps);
}
const journeyList = (steps) => `<ol class="journey">${steps.map((x) => `<li class="${x.state}"><span class="mark" aria-hidden="true">${x.state === 'done' ? '&#10003;' : ''}</span>
    <span>${esc(x.label)}${x.state === 'booked' ? `<span class="when">${esc(sessionWhen(x.when).replace(/ at .*/, ''))}</span>` : ''}${x.state === 'done' ? '<span class="sr"> (done)</span>' : ''}</span></li>`).join('')}</ol>`;

// ---------- Transformation journey ----------
async function journeyHtml(c) {
  const past = calendar.calendarStatus().connected ? calendar.pastSessionsFor(c.email) : [];
  const upcoming = calendar.calendarStatus().connected ? calendar.sessionsFor(c.email) : [];
  const { rows } = await db.q("SELECT 1 FROM documents WHERE client_id=$1 AND title ~* 'bible' LIMIT 1", [c.id]);
  const finished = R.isGraduate(c, R.today()) && !upcoming.length;
  const steps = R.transformationJourney(past, upcoming, rows.length > 0, finished);
  return `<ol class="journey">${steps.map((x) => `<li class="${x.state}"><span class="mark" aria-hidden="true">${x.state === 'done' ? '&#10003;' : ''}</span>
    <span>${esc(x.label)}${x.state === 'booked' ? `<span class="when">${esc(sessionWhen(x.when).replace(/ at .*/, ''))}</span>` : ''}${x.state === 'done' ? '<span class="sr"> (done)</span>' : ''}</span></li>`).join('')}</ol>`;
}

// ---------- picks to review, with a 24-hour countdown ----------
async function picksHtml(c) {
  const { rows } = await db.q("SELECT * FROM requests WHERE client_id=$1 AND status='picks_ready' AND picks_ready_at > now() - interval '3 days' ORDER BY picks_ready_at", [c.id]);
  return rows.map((r) => {
    const end = R.picksDeadline(r.picks_ready_at);
    const label = R.requestLabel(r);
    const what = R.picksWord(label);
    const open = end > new Date();
    const tz = process.env.APP_TIMEZONE || 'America/New_York';
    const by = end.toLocaleString('en-US', { timeZone: tz, weekday: 'long', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    return `<section class="card lux picks"><p class="eyebrow">Ready for you</p><h2>Your ${esc(what)} picks are ready</h2>
      ${open ? `<p class="countdown" data-end="${end.toISOString()}"><span class="big">24 hours</span> left to choose</p>
      <p>Please open your Hue &amp; Stripe closet and put a heart on each piece you would like me to order, and if I asked you about a color, leave a comment next to the heart by ${esc(by)}. Pieces can sell out quickly, and I don't re-source anything that sells out before you choose, so the sooner you decide, the more of your favorites we get.</p>
      <div class="actions">${hueBtn(c, 'Review my picks')}</div>`
      : `<p>Your 24 hours to choose are up. I'm placing your order with the pieces you hearted. Anything that doesn't work for you once it arrives, you mail back yourself.</p>`}
    </section>`;
  }).join('') + (rows.length ? `<script>(function(){function t(){document.querySelectorAll('.countdown[data-end]').forEach(function(el){var ms=new Date(el.dataset.end)-Date.now();var b=el.querySelector('.big');if(ms<=0){b.textContent='Time is up';el.lastChild.textContent='';return;}var h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000);b.textContent=(h?h+(h===1?' hour ':' hours '):'')+m+(m===1?' minute':' minutes');});}t();setInterval(t,30000);})();</script>` : '');
}

// ---------- documents ----------
async function newDocsHtml(c) {
  const { rows } = await db.q("SELECT id, title FROM documents WHERE client_id=$1 AND created_at > now() - interval '14 days' ORDER BY created_at DESC LIMIT 3", [c.id]);
  if (!rows.length) return '';
  return `<section class="card lux newdoc"><p class="eyebrow">New for you</p>${rows.map((d) => `<h2>${esc(d.title)}</h2>`).join('')}
    <p>${rows.length === 1 ? 'It is ready' : 'They are ready'} in My Documents, so you can open ${rows.length === 1 ? 'it' : 'them'} anytime, even from a dressing room.</p>
    <div class="actions"><a class="btn" href="/documents">Open My Documents</a></div></section>`;
}

// Every document opens through /documents/:id/open, so Michelle can see when she opened it.
const docHref = (d) => `/documents/${d.id}/open`;
router.get('/documents/:id/open', requireClient, async (req, res, next) => {
  try {
    const { rows: [d] } = await db.q('SELECT id, title, url FROM documents WHERE id=$1 AND client_id=$2', [req.params.id, req.member.id]);
    if (!d) return res.redirect('/documents');
    if (!req.previewing) activity.record(req.member.id, 'document', d.title);
    res.redirect(d.url || `/documents/${d.id}/view`);
  } catch (err) { next(err); }
});

// Uploaded files open on a page of The Lounge with a Back button at the top. On an iPhone, the
// home-screen app has no browser buttons, so a PDF opened on its own left her with no way back.
router.get('/documents/:id/view', requireClient, async (req, res, next) => {
  try {
    const { rows: [d] } = await db.q('SELECT id, title, filename, mime FROM documents WHERE id=$1 AND client_id=$2 AND data IS NOT NULL', [req.params.id, req.member.id]);
    if (!d) return res.redirect('/documents');
    const file = `/documents/${d.id}/file`;
    const name = String(d.filename || d.title || 'document');
    const isPdf = /pdf/i.test(d.mime || '') || /\.pdf$/i.test(name);
    const isImage = /^image\//i.test(d.mime || '');
    const bar = `<div class="docbar"><a class="btn ghost sm" href="/documents">Back to My Documents</a>
      <button class="btn sm" type="button" id="savecopy" data-src="${file}" data-name="${esc(name)}">Save a copy</button></div>`;
    let inner;
    if (isPdf) {
      inner = `<div id="pdf" data-src="${file}"><p class="small center" id="pdfmsg">Opening your document...</p></div>
        <script type="module">
          import * as pdfjs from '/pdfjs/pdf.min.mjs';
          pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
          const box = document.getElementById('pdf');
          const msg = document.getElementById('pdfmsg');
          try {
            const doc = await pdfjs.getDocument({ url: box.dataset.src }).promise;
            msg.remove();
            // Pages draw as she scrolls to them, and pages far away are cleared, so a long
            // Style Bible never uses up an iPhone's memory.
            const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
            const first = await doc.getPage(1);
            const base = first.getViewport({ scale: 1 });
            const slots = [];
            for (let n = 1; n <= doc.numPages; n++) {
              const slot = document.createElement('div');
              slot.className = 'pdfpage';
              slot.style.aspectRatio = base.width + ' / ' + base.height;
              slot.dataset.n = n;
              box.appendChild(slot);
              slots.push(slot);
            }
            const draw = async (slot) => {
              if (slot.dataset.drawn) return;
              slot.dataset.drawn = '1';
              const page = await doc.getPage(Number(slot.dataset.n));
              const one = page.getViewport({ scale: 1 });
              const vp = page.getViewport({ scale: (slot.clientWidth / one.width) * ratio });
              slot.style.aspectRatio = one.width + ' / ' + one.height;
              const canvas = document.createElement('canvas');
              canvas.width = vp.width; canvas.height = vp.height;
              slot.appendChild(canvas);
              await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, canvas }).promise;
            };
            const clear = (slot) => { if (!slot.dataset.drawn) return; slot.innerHTML = ''; delete slot.dataset.drawn; };
            const io = new IntersectionObserver((entries) => {
              entries.forEach((e) => { if (e.isIntersecting) draw(e.target); });
            }, { rootMargin: '1200px 0px' });
            const far = new IntersectionObserver((entries) => {
              entries.forEach((e) => { if (!e.isIntersecting) clear(e.target); });
            }, { rootMargin: '6000px 0px' });
            slots.forEach((sl) => { io.observe(sl); far.observe(sl); });
          } catch (e) {
            msg.textContent = 'This document did not open here. Tap Save a copy to open it on your phone.';
          }
        </script>`;
    } else if (isImage) {
      inner = `<img class="docimage" src="${file}" alt="${esc(d.title)}">`;
    } else {
      inner = '<p class="center">This kind of file opens in another app on your phone. Tap Save a copy to open it.</p>';
    }
    const script = `<script>(function(){var b=document.getElementById('savecopy');if(!b)return;b.addEventListener('click',async function(){
      try{var r=await fetch(b.dataset.src);var blob=await r.blob();var f=new File([blob],b.dataset.name,{type:blob.type});
        if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return;}
        var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=b.dataset.name;document.body.appendChild(a);a.click();a.remove();
      }catch(e){}});})();</script>`;
    res.send(layout({ title: d.title, user: req, body: `${bar}<h1 class="doctitle">${esc(d.title)}</h1>${inner}${script}` }));
  } catch (err) { next(err); }
});

router.get('/documents', requireClient, async (req, res, next) => {
  try {
    const { rows } = await db.q('SELECT id, title, url, filename, created_at FROM documents WHERE client_id=$1 ORDER BY created_at DESC', [req.member.id]);
    if (!rows.length) return res.redirect('/');
    const body = sec('Your documents') + rows.map((d) => `<div class="card doc"><h3>${esc(d.title)}</h3>
      <p class="small">Added ${esc(R.pretty(d.created_at.toISOString().slice(0, 10)))}</p>
      <p><a class="btn sm" href="${esc(docHref(d))}"${d.url ? ' target="_blank" rel="noopener"' : ''}>Open</a></p></div>`).join('');
    await clientPage(req, res, '/documents', 'My Documents', body);
  } catch (err) { next(err); }
});

router.get('/documents/:id/file', requireClient, async (req, res, next) => {
  try {
    const { rows: [d] } = await db.q('SELECT filename, mime, data FROM documents WHERE id=$1 AND client_id=$2 AND data IS NOT NULL', [req.params.id, req.member.id]);
    if (!d) return res.redirect('/documents');
    const safe = String(d.filename || 'document').replace(/[^\w.\- ]+/g, '_');
    res.setHeader('Content-Type', d.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${safe}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(d.data);
  } catch (err) { next(err); }
});

// Offer buttons open through /offer/:id, so Michelle can see which offers she looked at.
router.get('/offer/:id', requireClient, async (req, res, next) => {
  try {
    const { rows: [o] } = await db.q("SELECT name, url FROM offers WHERE id=$1 AND COALESCE(url,'') <> ''", [Number(req.params.id) || 0]);
    if (!o) return res.redirect('/work-with-me');
    if (!req.previewing) activity.record(req.member.id, 'offer', o.name);
    res.redirect(o.url);
  } catch (err) { next(err); }
});

// ---------- one year after The Transformation ----------
async function anniversaryHtml(c) {
  if (!R.anniversaryDue(c, R.today())) return '';
  const { rows } = await db.q("SELECT id, name, url FROM offers WHERE active AND COALESCE(url,'') <> '' AND name IN ('The Update', 'The Style Strategy Hour') ORDER BY position");
  const btns = rows.length
    ? rows.map((o, i) => `<a class="btn${i ? ' ghost' : ''}" href="/offer/${o.id}" target="_blank" rel="noopener">${esc(o.name)}</a>`).join('')
    : '<a class="btn" href="/work-with-me">Ways to work with me</a>';
  return `<section class="card lux anniversary"><p class="eyebrow">One year ago</p><h2>Happy Transformation anniversary</h2>
    <p>A year ago this month, we started your Transformation. I would love to hear how your wardrobe is working for you now. If you're ready for a refresh, The Update and The Style Strategy Hour are both open to you.</p>
    <div class="actions">${btns}</div></section>`;
}

// ---------- keep the app on her phone ----------
// Android Chrome offers its own install button (the button below). iPhone has no such button for
// websites, so iPhone gets clear Share menu steps instead. Each phone sees only its own steps.
function homeScreenHtml() {
  return `<section class="card homescreen" id="a2hs" hidden><h3>Keep The Lounge on your phone</h3>
    <div data-os="android" hidden>
      <p>Add The Lounge to your home screen, and it opens like any other app, already signed in.</p>
      <p data-install hidden><button class="btn" type="button" id="a2hs-install">Add to my home screen</button></p>
      <p data-manual>In Chrome, tap the three dots in the top right corner, then tap <strong>Add to home screen</strong> and choose <strong>Install</strong>. On some phones the menu says <strong>Install app</strong> instead.</p>
    </div>
    <div data-os="ios" hidden>
      <p>Add The Lounge to your home screen, and it opens like any other app, already signed in.</p>
      <ol>
        <li>Tap the Share button <svg class="shareicon" viewBox="0 0 20 24" aria-label="the Share button" role="img"><path d="M10 2v13M6 6l4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6 10H3v12h14V10h-3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg> at the bottom of Safari. On some iPhones it sits at the top, or under the three dots next to the address.</li>
        <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
        <li>Tap <strong>Add</strong> in the top right corner.</li>
      </ol>
    </div>
    <p><button class="linkbtn" type="button" onclick="localStorage.setItem('a2hs','1');document.getElementById('a2hs').hidden=true">Got it</button></p></section>
    <script>(function(){
      var card=document.getElementById('a2hs');
      var app=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone;
      var ua=navigator.userAgent;var ios=/iPhone|iPad|iPod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);var android=/Android/.test(ua);
      if(app||localStorage.getItem('a2hs')||!(ios||android))return;
      card.querySelector('[data-os="'+(ios?'ios':'android')+'"]').hidden=false;card.hidden=false;
      var later;window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();later=e;card.querySelector('[data-install]').hidden=false;card.querySelector('[data-manual]').hidden=true;});
      document.getElementById('a2hs-install').addEventListener('click',function(){if(!later)return;later.prompt();later.userChoice.then(function(r){if(r.outcome==='accepted'){localStorage.setItem('a2hs','1');card.hidden=true;}later=null;});});
      window.addEventListener('appinstalled',function(){localStorage.setItem('a2hs','1');card.hidden=true;});
    })();</script>`;
}

// ---------- Google review ----------
async function reviewHtml(c) {
  const set = await referrals.getSettings();
  if (!set.review_url || !R.reviewDue(c, R.today(), calendar.pastSessionsFor(c.email), process.env.APP_TIMEZONE || 'America/New_York')) return '';
  const { rows } = await db.q("SELECT 1 FROM nudges_sent WHERE client_id=$1 AND key='review'", [c.id]);
  if (rows.length) return '';
  return `<section class="card lux review"><p class="eyebrow">A small favor</p><h2>Would you share your story?</h2>
    <p>When a woman is deciding whether to invest in herself, reading about another woman's experience is often what helps her take a chance on herself. If our time together made a difference for you, a few words in a Google review could be the encouragement she needs. It takes about two minutes.</p>
    <p>If you are not sure where to start, any of these will help her picture it:</p>
    <ul class="prompts">
      <li>What was getting dressed like before we worked together, and what is it like now?</li>
      <li>What has changed in your everyday life since then?</li>
      <li>What was it like working with me?</li>
    </ul>
    <div class="actions"><a class="btn" href="/review" target="_blank" rel="noopener">Write a Google review</a></div>
    <form method="post" action="/review/done" class="center"><button class="linkbtn">I already left one</button></form></section>`;
}

const reviewDone = (c) => db.q("INSERT INTO nudges_sent (client_id, key) VALUES ($1, 'review') ON CONFLICT DO NOTHING", [c.id]);

// Opening the review link counts as done, so the card does not keep asking.
router.get('/review', requireClient, async (req, res, next) => {
  try {
    const set = await referrals.getSettings();
    if (!set.review_url) return res.redirect('/');
    await reviewDone(req.member);
    res.redirect(set.review_url);
  } catch (err) { next(err); }
});

router.post('/review/done', requireClient, async (req, res, next) => {
  try { await reviewDone(req.member); res.redirect('/'); } catch (err) { next(err); }
});

// ---------- after-session offer ----------
async function afterOfferHtml(c) {
  const set = await referrals.getSettings();
  const o = R.afterSessionOffer(calendar.pastSessionsFor(c.email), set, R.today(), process.env.APP_TIMEZONE || 'America/New_York');
  if (!o) return '';
  return `<section class="card lux offer-after"><p class="eyebrow">Just for you</p><h2>${esc(set.after_offer_title || 'A thank-you offer')}</h2>
    ${set.after_offer_text ? `<p>${esc(set.after_offer_text)}</p>` : ''}
    ${set.after_offer_code ? `<p>Use code <strong class="code">${esc(set.after_offer_code)}</strong> at checkout. <button class="linkbtn" type="button" data-code="${esc(set.after_offer_code)}" onclick="var b=this;(navigator.clipboard?navigator.clipboard.writeText(b.dataset.code):Promise.reject()).then(function(){b.textContent='Copied'},function(){})">Copy the code</button></p>` : ''}
    <p class="small">This offer is yours through ${esc(R.pretty(o.lastDay))}.</p>
    <div class="actions"><a class="btn" href="${esc(set.after_offer_url)}" target="_blank" rel="noopener">Book now</a></div></section>`;
}

// ---------- seasonal shop note ----------
async function seasonalHtml(c) {
  const set = await referrals.getSettings();
  const n = await seasonal.nudgeFor(c, set);
  if (!n) return '';
  const Season = n.season === 'spring' ? 'Spring' : 'Fall';
  if (n.priority) {
    const why = n.kind === 'evolution' ? 'your Evolution year' : 'your Front Row membership';
    const btn = n.kind === 'evolution'
      ? voxerBtn('Plan my ' + n.season + ' shop', 'btn')
      : `<a class="btn" href="${esc(set.seasonal_shop_url)}" target="_blank" rel="noopener">Book my ${n.season} shop</a>`;
    return `<section class="card lux nudge priority"><p class="eyebrow">Priority booking</p><h2>Your early invitation for ${Season}</h2>
      <p>Before I open ${n.season} seasonal shops to everyone on ${esc(R.prettyShort(n.everyone))}, you get first choice of dates. Priority booking is part of ${why}, and I'm holding these spots for you now.</p>
      <div class="actions">${btn}</div></section>`;
  }
  if (n.kind === 'evolution') {
    return `<section class="card lux nudge"><p class="eyebrow">${Season} Seasonal Shop</p><h2>It's time for your ${n.season} shop</h2>
      <p>${Season} is the window for your seasonal shop, and it runs until ${esc(R.prettyShort(n.end))}. Send me a Voxer with what is coming up for you this season, and we will set a date.</p>
      <div class="actions">${voxerBtn('Plan my ' + n.season + ' shop', 'btn')}</div></section>`;
  }
  const grads = R.kindOf(c) === 'transformation';
  return `<section class="card lux nudge"><p class="eyebrow">${grads ? 'For Transformation graduates' : 'Seasonal shops'}</p><h2>The Update is open for ${Season}</h2>
    <p>The Update is my seasonal refresh, and I'm booking ${n.season} spots${grads ? ' for my Transformation graduates' : ''} until ${esc(R.prettyShort(n.end))}. If you would like one this season, grab your spot.</p>
    <div class="actions"><a class="btn" href="${esc(set.seasonal_shop_url)}" target="_blank" rel="noopener">Book The Update</a></div></section>`;
}

// ---------- the client's own referral link ----------
async function referralHtml(req, c) {
  const code = await referrals.ensureRefCode(c);
  const link = `${baseUrl(req)}/r/${code}`;
  const mine = await referrals.referralsBy(c.id);
  const label = (r) => (r.reward === 'delivered' ? 'Your Outfit Refresh is in your closet'
    : r.reward === 'earned' ? 'Started with me. Your Outfit Refresh is on its way'
      : 'Booking a call with me');
  return `${sec('Refer a friend')}
    <section class="card refer">
      <p>When a friend you send my way starts The Transformation or The Evolution, I will style an Outfit Refresh for you: 8 new looks in your Hue &amp; Stripe closet, a $245 value. Share your personal link so I know she came from you.</p>
      <p class="reflink"><input readonly value="${esc(link)}" aria-label="Your referral link" id="reflink"></p>
      <div class="actions inline">
        <button class="btn sm" type="button" onclick="(function(b){var i=document.getElementById('reflink');i.select();(navigator.clipboard?navigator.clipboard.writeText(i.value):Promise.reject()).then(function(){b.textContent='Copied'},function(){document.execCommand('copy');b.textContent='Copied'})})(this)">Copy my link</button>
        <button class="btn sm ghost share" type="button" hidden onclick="navigator.share({title:'Michelle Glass Styling',text:'I think you would love working with Michelle.',url:document.getElementById('reflink').value}).catch(function(){})">Share</button>
      </div>
      <script>if (navigator.share) document.querySelectorAll('.refer .share').forEach(function(b){b.hidden=false});</script>
      ${mine.length ? `<ul class="refs">${mine.map((r) => `<li><strong>${esc(first(r.friend_name) || 'A friend')}</strong> <span class="small">${esc(label(r))}</span></li>`).join('')}</ul>` : ''}
    </section>`;
}

// ---------- sessions from Michelle's Google Calendar ----------
async function sessionsHtml(c, limit) {
  const set = await referrals.getSettings();
  // On the Sessions tab, Front Row members also see their next three monthly calls.
  const calls = limit ? [] : frontRowCalls(c, set, 3);
  if (!calendar.calendarStatus().connected && !calls.length) return '';
  const mine = calendar.calendarStatus().connected ? calendar.sessionsFor(c.email) : [];
  const all = [...mine, ...calls.filter((x) => !mine.some((m) => /front row call/i.test(m.title) && m.start.toDateString() === x.start.toDateString()))]
    .sort((a, b) => a.start - b.start);
  if (limit && !all.length) return '';
  const list = limit ? all.slice(0, limit) : all;
  let html = sec(limit ? 'Coming up' : 'Your sessions');
  if (!list.length) return html + '<p class="small">Your next session will show up here as soon as it is on my calendar.</p>';
  html += list.map((x) => x.noAppt ? `<div class="card session shopping">
    <div class="prow"><strong>Shopping day</strong></div>
    <p class="dates">${esc(sessionWhen(x.start).replace(/ at .*/, ''))}</p>
    <p>This is the day I shop for you. Keep your phone close, because I'll reach out if a store declines your card and we need to sort it out quickly.</p>
  </div>` : `<div class="card session">
    <div class="prow"><strong>${esc(x.title)}</strong></div>
    <p class="dates">${esc(sessionWhen(x.start))}</p>
    ${sessionHow(x) ? `<p class="how">${esc(sessionHow(x))}</p>` : ''}
    ${x.inPerson ? `<p class="small">Where: ${esc(x.place)}</p>` : ''}
    ${x.link ? `<p><a class="btn sm" href="${esc(x.link)}" target="_blank" rel="noopener">${x.frCall ? 'Join the Front Row call' : 'Join the session'}</a></p>` : ''}
    <p class="small">${x.frCall ? 'Bring your question, and a photo if it helps me see what you mean. Every woman in the room gets her own ten minutes with me.' : isWardrobe(x.title)
      ? 'Your wardrobe appointment is timed around your return windows, so it stays on the date we set together. If something urgent comes up, send me a Voxer and we will figure it out.'
      : `If you need a different time, ${reachLine(c)} and I will find another spot for you.`}</p>
  </div>`).join('');
  if (limit && all.length > limit) html += `<p class="center"><a class="btn ghost sm" href="/sessions">See all your sessions</a></p>`;
  return html;
}

// ---------- mini shop ----------
async function lockedPage(req, res, item, reason) {
  return res.send(layout({ title: R.ITEM[item].short, user: req, body: `<a class="back" href="/year">Back</a><section class="card lux center"><h1>${esc(R.ITEM[item].short)} request</h1><p>${blockMessage(reason, req.member, item)}</p>${voxerBtn('Message me on Voxer', 'btn')}</section>` }));
}

router.get('/mini-shop', requireClient, async (req, res, next) => {
  try {
    const c = req.member;
    const used = await usage.usedFor(c);
    const block = R.requestBlock(c, 'mini_shop', used);
    if (block) return lockedPage(req, res, 'mini_shop', block);
    const left = R.allowances(c.level, used).find((a) => a.key === 'mini_shop').left;
    res.send(layout({ title: 'Mini shop', user: req, body: `<a class="back" href="/year">Back</a>
      <h1>Request a mini shop</h1>
      <div class="flash ok">You have ${left} of 4 mini shops left this year. Sending this request uses one.</div>
      <p>Tell me what you need, and I will pull up to 10 picks for you in Hue &amp; Stripe within 5 business days.</p>
      <form method="post" action="/mini-shop" class="stack">
        <label>What are you shopping for?<textarea name="what" required rows="3"></textarea></label>
        <label>The occasion or the gap in your closet<textarea name="gap" rows="2"></textarea></label>
        <label>Your budget<input name="budget"></label>
        <label>When do you need it?<input name="timing"></label>
        <label>Anything to avoid?<textarea name="avoid" rows="2"></textarea></label>
        <button class="btn">Send my request</button>
      </form>` }));
  } catch (err) { next(err); }
});

router.post('/mini-shop', requireClient, async (req, res, next) => {
  const conn = await db.pool.connect();
  try {
    const c = req.member;
    const details = { what: req.body.what, gap: req.body.gap, budget: req.body.budget, timing: req.body.timing, avoid: req.body.avoid };
    await conn.query('BEGIN');
    const { rows: [locked] } = await conn.query('SELECT * FROM clients WHERE id=$1 FOR UPDATE', [c.id]);
    const used = await usage.usedFor(c, conn);
    const block = R.requestBlock(locked, 'mini_shop', used);
    if (block || !String(details.what || '').trim()) {
      await conn.query('ROLLBACK');
      return block ? lockedPage(req, res, 'mini_shop', block) : res.redirect('/mini-shop');
    }
    const due = R.addBusinessDays(R.today(), R.PICKS_BUSINESS_DAYS, await db.daysOffSet());
    const { rows: [r] } = await conn.query("INSERT INTO requests (client_id, kind, details, due_on) VALUES ($1,'mini_shop',$2,$3) RETURNING *", [c.id, details, due]);
    await conn.query("INSERT INTO usage (client_id, item, amount, happened_on, note, request_id) VALUES ($1,'mini_shop',1,$2,'Requested in the app',$3)", [c.id, R.today(), r.id]);
    await conn.query('COMMIT');
    await notifyMichelle(`New mini shop request from ${c.name}`,
      `${c.name} (${c.email}) requested a mini shop.\n\nShopping for: ${details.what}\nOccasion or gap: ${details.gap || '-'}\nBudget: ${details.budget || '-'}\nTiming: ${details.timing || '-'}\nAvoid: ${details.avoid || '-'}\n\nPicks are due in Hue & Stripe by ${R.pretty(due)}.\nOpen her record: ${baseUrl(req)}/admin/clients/${c.id}`);
    res.send(layout({ title: 'Request sent', user: req, body: `<section class="card lux center">
      <h1>Your request is in</h1>
      <p>Thank you. I will have up to 10 picks waiting in your Hue &amp; Stripe closet by <strong>${esc(R.pretty(due))}</strong>.</p>
      <p>Once they are there, please put a heart on each piece you would like me to order, and if I asked you about a color, leave a comment next to the heart within 24 hours, and I will place your order. Anything that does not work for you, you mail back yourself.</p>
      <p>Want to talk it through? Send me a message on Voxer.</p>
      <div class="actions">${voxerBtn('Open Voxer', 'btn')}<a class="btn ghost" href="/year">Back to My Year</a></div></section>` }));
  } catch (err) {
    await conn.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

// ---------- occasion styling ----------
router.get('/occasion', requireClient, async (req, res, next) => {
  try {
    const c = req.member;
    const used = await usage.usedFor(c);
    const block = R.requestBlock(c, 'occasion', used);
    if (block) return lockedPage(req, res, 'occasion', block);
    const left = R.allowances(c.level, used).find((a) => a.key === 'occasion').left;
    const t = R.today();
    const types = Object.entries(R.OCCASION_TYPES);
    res.send(layout({ title: 'Occasion Styling', user: req, body: `<a class="back" href="/year">Back</a>
      <h1>Request an Occasion Styling</h1>
      <div class="flash ok">You have ${left} of 2 Occasion Stylings left this year. Sending this request uses one.</div>
      <form method="post" action="/occasion" class="stack" id="occ">
        <fieldset><legend>What is it for?</legend>
          ${types.map(([k, v], i) => `<label class="radio"><input type="radio" name="type" value="${k}" data-days="${v.days}" data-weeks="${v.weeks}" ${i === 0 ? 'checked' : ''}> ${esc(v.label)}</label>`).join('')}
        </fieldset>
        <label><span id="dlabel">Date of the event</span><input type="date" name="date" required min="${t}"></label>
        <div id="lead" class="flash warn" hidden></div>
        <label>Tell me about it<textarea name="about" rows="3" placeholder="Where you are going, the dress code, who will be there"></textarea></label>
        <label>Anything else I should know?<textarea name="notes" rows="2"></textarea></label>
        <p class="small" id="explain">${esc(R.OCCASION_TYPES.event.explain)}</p>
        <button class="btn" id="occbtn">Send my request</button>
      </form>
      <script>
      (function(){
        var f=document.getElementById('occ'),lead=document.getElementById('lead'),btn=document.getElementById('occbtn'),dl=document.getElementById('dlabel'),ex=document.getElementById('explain');
        var explain=${JSON.stringify(Object.fromEntries(types.map(([k, v]) => [k, v.explain])))};
        var today=${JSON.stringify(t)};
        function addDays(d,n){var x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);}
        function pretty(d){return new Date(d+'T00:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'});}
        function check(){
          var r=f.querySelector('input[name=type]:checked'),d=f.date.value;
          dl.textContent=r.value==='event'?'Date of the event':'The day you leave';
          ex.textContent=explain[r.value];
          if(!d){lead.hidden=true;btn.disabled=false;return;}
          var earliest=addDays(today,+r.dataset.days);
          if(d<earliest){lead.hidden=false;lead.textContent='This date is a little too close. This kind of styling needs at least '+r.dataset.weeks+' weeks, so the earliest date that works is '+pretty(earliest)+'. Send me a message on Voxer and we will see what we can do.';btn.disabled=true;}
          else{lead.hidden=true;btn.disabled=false;}
        }
        f.addEventListener('change',check);f.addEventListener('input',check);check();
      })();
      </script>` }));
  } catch (err) { next(err); }
});

router.post('/occasion', requireClient, async (req, res, next) => {
  const conn = await db.pool.connect();
  try {
    const c = req.member;
    const { type, date, about, notes } = req.body;
    const check = R.occasionCheck(type, date);
    if (!check.ok) {
      conn.release();
      const t = R.OCCASION_TYPES[type];
      const msg = check.reason === 'too_soon'
        ? `This date is a little too close. ${esc(t.label)} needs at least ${t.weeks} weeks, so the earliest date that works is ${esc(R.prettyShort(check.earliest))}. Send me a message on Voxer and we will see what we can do.`
        : 'Please choose what it is for and the date.';
      return res.send(layout({ title: 'Occasion Styling', user: req, body: `<a class="back" href="/occasion">Back</a><section class="card lux center"><h1>Let's talk first</h1><p>${msg}</p>${voxerBtn('Message me on Voxer', 'btn')}</section>` }));
    }
    await conn.query('BEGIN');
    const { rows: [locked] } = await conn.query('SELECT * FROM clients WHERE id=$1 FOR UPDATE', [c.id]);
    const used = await usage.usedFor(c, conn);
    const block = R.requestBlock(locked, 'occasion', used);
    if (block) {
      await conn.query('ROLLBACK');
      conn.release();
      return lockedPage(req, res, 'occasion', block);
    }
    const details = { type, date, about, notes };
    const { rows: [r] } = await conn.query("INSERT INTO requests (client_id, kind, details) VALUES ($1,'occasion',$2) RETURNING *", [c.id, details]);
    await conn.query("INSERT INTO usage (client_id, item, amount, happened_on, note, request_id) VALUES ($1,'occasion',1,$2,'Requested in the app',$3)", [c.id, R.today(), r.id]);
    await conn.query('COMMIT');
    conn.release();
    await notifyMichelle(`New Occasion Styling request from ${c.name}`,
      `${c.name} (${c.email}) requested an Occasion Styling.\n\nType: ${R.OCCASION_TYPES[type].label}\nDate: ${R.pretty(date)}\nAbout it: ${about || '-'}\nNotes: ${notes || '-'}\n\nOpen her record: ${baseUrl(req)}/admin/clients/${c.id}`);
    res.send(layout({ title: 'Request sent', user: req, body: `<section class="card lux center">
      <h1>Your request is in</h1>
      <p>Thank you. I have your ${type === 'event' ? 'event' : 'trip'} on <strong>${esc(R.pretty(date))}</strong>, and I will reach out on Voxer to talk through the details.</p>
      <div class="actions">${voxerBtn('Open Voxer', 'btn')}<a class="btn ghost" href="/year">Back to My Year</a></div></section>` }));
  } catch (err) {
    await conn.query('ROLLBACK').catch(() => {});
    try { conn.release(); } catch (_) { /* already released */ }
    next(err);
  }
});

module.exports = router;
