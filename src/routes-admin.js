const express = require('express');
const R = require('./rules');
const db = require('./db');
const usage = require('./usage');
const { layout, esc, sec, flash, sessionWhen, sessionHow } = require('./views');
const { sendSignInLink, setView, clearView, feedToken, hookToken } = require('./auth');
const kajabi = require('./kajabi');
const seasonal = require('./seasonal');
const multer = require('multer');
const { send } = require('./email');
const MAX_MB = 50;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } });
const calendar = require('./calendar');
const referrals = require('./referrals');
const shops = require('./shops');

const router = express.Router();
const { baseUrl } = require('./url');
const activity = require('./activity');
// A date for the activity lists, in Michelle's time zone: "Dec 18" (with the year if it is not this year).
const when = (d) => {
  const day = new Date(d).toLocaleDateString('en-CA', { timeZone: process.env.APP_TIMEZONE || 'America/New_York' });
  return R.prettyShort(day);
};

router.use((req, res, next) => {
  if (req.isAdmin) return next();
  if (req.member) return res.redirect('/');
  return res.redirect('/signin');
});

const page = (req, title, body) => layout({ title, body, user: req, admin: true, wide: true });
const levelName = (lvl) => { const l = R.LEVELS[lvl]; return l ? `${l.title}${l.sub ? ` (${l.sub})` : ''}` : lvl; };
const levelOptions = (cur) => (cur ? '' : '<option value="" selected disabled>Choose her package</option>')
  + Object.keys(R.LEVELS).map((k) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(levelName(k))}</option>`).join('');

function cleanClient(body) {
  const c = {
    name: String(body.name || '').trim(),
    email: String(body.email || '').trim().toLowerCase(),
    level: R.LEVELS[body.level] ? body.level : 'transformation',
    start_date: R.isValidDate(body.start_date) ? body.start_date : null,
    end_date: R.isValidDate(body.end_date) ? body.end_date : null,
    payment_status: body.payment_status === 'paused' ? 'paused' : 'active',
    hue_url: String(body.hue_url || '').trim() || null,
    notes: String(body.notes || '').trim() || null,
    show_evolution: body.show_evolution === 'on',
    show_voxer: body.show_voxer === 'on',
  };
  if (R.isYearLong(c.level) && c.start_date && !c.end_date) c.end_date = R.addMonths(c.start_date, 12);
  return c;
}

function clientForm(c = {}, action, button, referrerOptions = '') {
  return `<form method="post" action="${action}" class="grid2">
    <label>Name<input name="name" required value="${esc(c.name)}"></label>
    <label>Email<input type="email" name="email" required value="${esc(c.email)}"></label>
    <label>Package<select name="level" required>${levelOptions(c.level)}</select><span class="small">Picked the wrong one? Change it here and click Save changes. Everything else stays.</span></label>
    <label>Payment status<select name="payment_status"><option value="active" ${c.payment_status !== 'paused' ? 'selected' : ''}>Active</option><option value="paused" ${c.payment_status === 'paused' ? 'selected' : ''}>Paused</option></select></label>
    <label>Start date (first payment)<input type="date" name="start_date" value="${esc(c.start_date)}"></label>
    <label>End date<input type="date" name="end_date" value="${esc(c.end_date)}"><span class="small">The Evolution and The Front Row: leave blank and the app sets it 12 months after the start date. The Transformation and The Style Refinement: optional (Looks are done on your to-do list fills it in for The Style Refinement). Once this date passes, she counts as finished (Work With Me, The Update and her next steps open).</span></label>
    <label class="full">Her Hue &amp; Stripe link<input name="hue_url" value="${esc(c.hue_url)}" placeholder="https://"></label>
    <label class="full check"><input type="checkbox" name="show_evolution" ${c.show_evolution === false ? '' : 'checked'}> Suggest The Evolution to her<span class="small">Untick this and she never sees The Evolution in her app, as a first year or a renewal. Nothing tells her it is off.</span></label>
    <label class="full check"><input type="checkbox" name="show_voxer" ${c.show_voxer === false ? '' : 'checked'}> Voxer follows her plan<span class="small">Leave this ticked and Voxer opens and closes on its own: through two weeks after her Style Bible for The Transformation, all year for The Evolution. Untick it only if you need to turn Voxer off early, for example after a glitch. Ticking it again never keeps Voxer open past her planned date.</span></label>
    <label class="full">Private notes (she never sees these)<textarea name="notes" rows="2">${esc(c.notes)}</textarea></label>
    ${referrerOptions ? `<label class="full">Referred by<select name="referred_by"><option value="">Nobody, or I am not sure</option>${referrerOptions}</select><span class="small">If a friend's referral link sent her, the app finds it by her email. Choose a name here when she used a different email.</span></label>` : ''}
    <div class="full"><button class="btn">${esc(button)}</button></div>
  </form>`;
}

// ---------- Michelle's to-do list ----------
// Requests from clients, Outfit Refreshes she owes, and two things the app notices on its own:
// a Style Bible to upload after a wardrobe appointment, and an Evolution seasonal shop to book.
// The last two disappear by themselves once the Bible is uploaded or the shop is on her calendar.
const tick = (action, label = 'Done') => `<form method="post" action="${action}"><input type="hidden" name="from" value="list"><button class="tick" title="Check this off"><span class="box" aria-hidden="true"></span>${esc(label)}</button></form>`;
const tzName = () => process.env.APP_TIMEZONE || 'America/New_York';
const at = (d) => new Date(d).toLocaleString('en-US', { timeZone: tzName(), weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

async function todoHtml(clients, open, owed, t) {
  const items = [];
  for (const r of open) {
    const name = R.requestLabel(r);
    let what; let when; const acts = [];
    if (r.status === 'picks_ready') {
      what = `${name} picks are with her`;
      when = `She chooses by ${at(R.picksDeadline(r.picks_ready_at))}`;
      acts.push(tick(`/admin/requests/${r.id}/done`, 'Ordered'));
    } else if (r.kind === 'mini_shop') {
      what = 'Mini shop: pull her picks';
      when = `Picks due ${R.prettyShort(r.due_on)}`;
      acts.push(`<form method="post" action="/admin/requests/${r.id}/picks-ready"><input type="hidden" name="from" value="list"><button class="btn sm">Picks are ready</button></form>`);
    } else {
      what = `Occasion Styling for ${String((R.OCCASION_TYPES[(r.details || {}).type] || {}).label || '').replace(/^An? /, 'her ')}`;
      when = `Her date is ${R.prettyShort(r.details.date)}`;
      acts.push(tick(`/admin/requests/${r.id}/done`));
    }
    items.push({ sort: r.due_on || (r.details || {}).date || t, id: r.client_id, who: r.name, what, when, acts: acts.join('') });
  }
  for (const f of owed) {
    items.push({ sort: f.earned_at.toISOString().slice(0, 10), id: f.referrer_id, who: f.name, what: 'Style her Outfit Refresh (8 looks)', when: `For referring ${f.friend_name || f.friend_email}`, acts: tick(`/admin/referrals/${f.id}/delivered`, 'Delivered') });
  }
  const set = await referrals.getSettings();
  for (const row of clients) {
    const m = await usage.withMilestones(row);
    const lvl = R.LEVELS[m.level] || {};
    if (lvl.kind === 'transformation' && m.wardrobe_on && m.wardrobe_on <= t && !m.bible_on && R.daysBetween(m.wardrobe_on, t) <= 60) {
      items.push({ sort: m.wardrobe_on, id: m.id, who: m.name, what: 'Upload her Style Bible', when: `Wardrobe appointment was ${R.prettyShort(m.wardrobe_on)}`, acts: '<span class="small">Checks itself off when you upload it</span>' });
    }
    if (lvl.kind === 'refinement' && !(m.end_date && m.end_date <= t) && calendar.calendarStatus().connected) {
      const closet = calendar.pastSessionsFor(m.email).find((x) => !x.noAppt && /closet/i.test(String(x.title || '')) && (!m.start_date || x.start.toLocaleDateString('en-CA', { timeZone: tzName() }) >= m.start_date));
      if (closet) {
        const day = closet.start.toLocaleDateString('en-CA', { timeZone: tzName() });
        items.push({ sort: day, id: m.id, who: m.name, what: 'The Style Refinement: style her 10 looks', when: `Closet session was ${R.prettyShort(day)}`,
          acts: `<form method="post" action="/admin/clients/${m.id}/refinement-done"><input type="hidden" name="from" value="list"><button class="tick" title="Check this off"><span class="box" aria-hidden="true"></span>Looks are done</button></form>` });
      }
    }
    if (lvl.evolution) {
      const n = await seasonal.nudgeFor(m, set, t);
      if (n && n.kind === 'evolution') items.push({ sort: n.end, id: m.id, who: m.name, what: `Book her ${n.season} seasonal shop`, when: `The window closes ${R.prettyShort(n.end)}`, acts: '<span class="small">Checks itself off once it is on your calendar</span>' });
    }
  }
  const { rows: shopping } = await db.q("SELECT s.*, c.name FROM shops s JOIN clients c ON c.id=s.client_id WHERE s.call_done_on IS NOT NULL AND s.request_id IS NULL");
  for (const s of shopping) {
    items.push({ sort: s.call_done_on, id: s.client_id, who: s.name,
      what: s.program === 'front_row' ? `Front Row shop, quarter ${s.quarter}: about 5 pieces and 5 looks` : 'The Update: shop her picks',
      when: `${s.program === 'front_row' ? 'Private hour' : 'Intake call'} was ${R.prettyShort(s.call_done_on)}`,
      acts: `<form method="post" action="/admin/shops/${s.id}/picks"><input type="hidden" name="from" value="list"><button class="btn sm">Picks are ready</button></form>` });
  }
  items.sort((x, y) => String(x.sort).localeCompare(String(y.sort)));
  let html = sec('Your to-do list');
  if (!items.length) return `${html}<p class="small">You are all caught up.</p>`;
  html += `<div class="tablewrap"><table class="todo"><tbody>${items.map((i) => `<tr><td><a href="/admin/clients/${i.id}">${esc(i.who)}</a></td><td>${esc(i.what)}<br><span class="small">${esc(i.when)}</span></td><td class="act">${i.acts}</td></tr>`).join('')}</tbody></table></div>`;
  return html;
}

// ---------- client list ----------
router.get('/', async (req, res, next) => {
  try {
    const { rows: clients } = await db.q('SELECT * FROM clients ORDER BY (level = \'transformation\'), end_date NULLS LAST, name');
    const { rows: used } = await db.q('SELECT client_id, item, SUM(amount)::int AS used FROM usage GROUP BY client_id, item');
    const { rows: open } = await db.q("SELECT r.*, c.name FROM requests r JOIN clients c ON c.id=r.client_id WHERE r.status <> 'done' ORDER BY COALESCE(r.due_on, r.created_at::date)");
    const { rows: owed } = await db.q("SELECT f.*, c.name FROM referrals f JOIN clients c ON c.id=f.referrer_id WHERE f.reward='earned' ORDER BY f.earned_at");
    const usedMap = {};
    for (const u of used) (usedMap[u.client_id] ||= {})[u.item] = u.used;
    for (const cl of clients) for (const [k, n] of Object.entries(usage.fromCalendar(cl))) (usedMap[cl.id] ||= {})[k] = ((usedMap[cl.id] || {})[k] || 0) + n;
    const t = R.today();
    const seen = await activity.lastSeenMap();

    let body = `<div class="prow"><h1>Your clients</h1><div class="actions inline"><a class="btn" href="/admin/clients/new">Add a client</a><a class="btn ghost" href="/admin/days-off">Days off</a><a class="btn ghost" href="/admin/settings">Settings</a></div></div>`;
    body += flash(req.query.msg);

    body += await todoHtml(clients, open, owed, t);

    body += sec('All clients');
    if (!clients.length) body += '<p>No clients yet. Add your first one to get started.</p>';
    else {
      body += `<div class="tablewrap"><table><thead><tr><th>Name</th><th>Level</th><th>End date</th><th>Payment</th><th>Last in The Lounge</th><th>Left this year</th></tr></thead><tbody>${clients.map((c) => {
        const list = R.allowances(c.level, usedMap[c.id] || {});
        const ended = c.end_date && t > c.end_date;
        return `<tr><td><a href="/admin/clients/${c.id}">${esc(c.name)}</a></td>
          <td>${esc(levelName(c.level))}</td>
          <td>${c.end_date ? esc(R.prettyShort(c.end_date)) + (ended ? ' <span class="tag">ended</span>' : '') : ''}</td>
          <td>${c.payment_status === 'paused' ? '<span class="tag warn">Paused</span>' : 'Active'}</td>
          <td class="small">${seen[c.id] ? esc(when(seen[c.id])) : '<span class="tag">Never</span>'}</td>
          <td class="small">${list.length ? list.map((a) => `${esc(a.short)} ${a.left}/${a.total}`).join(' · ') : R.kindOf(c) === 'front_row' ? (R.currentQuarter(c, t) ? `Quarter ${R.currentQuarter(c, t).n} of 4` : '') : R.kindOf(c) === 'refinement' ? 'The Style Refinement' : 'Transformation package'}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    }
    res.send(page(req, 'Admin', body));
  } catch (err) { next(err); }
});

// ---------- add a client ----------
router.get('/clients/new', async (req, res, next) => {
  try {
    const { rows } = await db.q('SELECT id, name FROM clients ORDER BY name');
    const options = rows.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('') || ' ';
    res.send(page(req, 'Add a client', `<a class="back" href="/admin">Back</a><h1>Add a client</h1>${clientForm({ start_date: R.today() }, '/admin/clients', 'Save client', options)}`));
  } catch (err) { next(err); }
});

router.post('/clients', async (req, res, next) => {
  try {
    const c = cleanClient(req.body);
    if (!c.name || !c.email) return res.redirect('/admin/clients/new');
    const existing = await db.clientByEmail(c.email);
    if (existing) return res.redirect(`/admin/clients/${existing.id}?msg=${encodeURIComponent('That email already belongs to this client.')}`);
    const { rows: [row] } = await db.q('INSERT INTO clients (name,email,level,start_date,end_date,payment_status,hue_url,notes,show_evolution,show_voxer) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id',
      [c.name, c.email, c.level, c.start_date, c.end_date, c.payment_status, c.hue_url, c.notes, c.show_evolution, c.show_voxer]);
    const referrer = await referrals.creditNewClient({ ...c, id: row.id }, Number(req.body.referred_by) || null);
    const msg = referrer
      ? `Client saved. ${referrer.name} referred her, so ${referrer.name.split(' ')[0]} has earned an Outfit Refresh, and the app has emailed her the good news. Send this client an invitation when you are ready.`
      : 'Client saved. Send her an invitation when you are ready.';
    res.redirect(`/admin/clients/${row.id}?msg=${encodeURIComponent(msg)}`);
  } catch (err) { next(err); }
});

// ---------- one client ----------
router.get('/clients/:id', async (req, res, next) => {
  try {
    const c = await db.clientById(req.params.id);
    if (!c) return res.redirect('/admin');
    const used = await usage.usedFor(c);
    const list = R.allowances(c.level, used);
    const { rows: reqs } = await db.q('SELECT * FROM requests WHERE client_id=$1 ORDER BY created_at DESC', [c.id]);
    const { rows: hist } = await db.q('SELECT * FROM usage WHERE client_id=$1 ORDER BY happened_on DESC, id DESC', [c.id]);
    const evo = R.LEVELS[c.level].evolution;
    const t = R.today();

    let body = `<a class="back" href="/admin">All clients</a>
      <div class="prow"><h1>${esc(c.name)}</h1><span>${esc(levelName(c.level))}</span></div>
      <form method="post" action="/admin/clients/${c.id}/view" class="actions inline"><button class="btn ghost sm">See her app</button></form>${flash(req.query.msg)}
      <div class="actions inline">
        <form method="post" action="/admin/clients/${c.id}/invite"><button class="btn">Send her a sign-in invitation</button></form>
        <form method="post" action="/admin/clients/${c.id}/payment"><input type="hidden" name="to" value="${c.payment_status === 'paused' ? 'active' : 'paused'}"><button class="btn ghost">${c.payment_status === 'paused' ? 'Resume her account' : 'Pause for a failed payment'}</button></form>
      </div>`;

    if (c.payment_status === 'paused') body += `<div class="flash warn">Paused. Her request forms are locked, and her end date stays ${esc(R.prettyShort(c.end_date))}.</div>`;

    if (R.kindOf(c) === 'transformation') {
      const m = await usage.withMilestones(c);
      const until = R.voxerUntil(m);
      const steps = R.nextSteps(m, t);
      const evoNote = c.show_evolution === false ? 'Off for her. She will not see The Evolution.'
        : steps.evolution ? 'Showing in her app now.'
        : 'Shows once her Style Bible is in her documents, or once her Voxer weeks end.';
      body += sec('Where she is');
      body += `<div class="tablewrap"><table><tbody>
        <tr><th>Wardrobe appointment</th><td>${m.wardrobe_on ? esc(R.pretty(m.wardrobe_on)) : 'Not on your calendar yet'}</td></tr>
        <tr><th>Voxer open through</th><td>${c.show_voxer === false ? 'Switched off by you' : until ? esc(R.pretty(until)) : 'Add her start date'}${m.wardrobe_on ? '' : ' <span class="small">(90 days after her start until her wardrobe appointment is booked)</span>'}</td></tr>
        <tr><th>Style Bible</th><td>${m.bible_on ? `Added ${esc(R.pretty(m.bible_on))}` : 'Not added yet'}</td></tr>
        <tr><th>The Evolution</th><td>${esc(evoNote)}</td></tr>
      </tbody></table></div>`;
      body += sec('Move her to The Evolution');
      body += `<form method="post" action="/admin/clients/${c.id}/evolve" class="grid2">
        <label>Her first Evolution payment date<input type="date" name="start_date" required value="${t}"></label>
        <div><p class="small">She keeps her history, and her Voxer access becomes year-long.</p><button class="btn">Move to The Evolution</button></div>
      </form>`;
    } else if (evo) {
      body += sec(`Her year: ${R.prettyShort(c.start_date)} to ${R.prettyShort(c.end_date)}`);
      body += `<p class="small">Seasonal shops, closet edits and quarterly calls count on their own once they happen on your Google Calendar with her as a guest. Mini shops and Occasion Stylings count when she sends a request. Use Log only for something that was never on your calendar.</p>`;
      body += `<div class="tablewrap"><table><thead><tr><th>Item</th><th>Used</th><th>Left</th><th>Log one</th><th>Adjust</th></tr></thead><tbody>${list.map((a) => `
        <tr><td><strong>${esc(a.label)}</strong></td><td>${a.used} of ${a.total}</td><td>${a.left}</td>
        <td><form method="post" action="/admin/clients/${c.id}/usage" class="mini"><input type="hidden" name="item" value="${a.key}"><input type="hidden" name="amount" value="1"><input type="date" name="happened_on" value="${t}" aria-label="Date"><input name="note" placeholder="Note" aria-label="Note"><button class="btn sm" ${a.left <= 0 ? 'disabled' : ''}>Log</button></form></td>
        <td><form method="post" action="/admin/clients/${c.id}/usage" class="mini"><input type="hidden" name="item" value="${a.key}"><input type="hidden" name="amount" value="-1"><input type="hidden" name="note" value="Given back by Michelle"><button class="btn sm ghost" ${a.used <= 0 ? 'disabled' : ''}>Give one back</button></form></td></tr>`).join('')}</tbody></table></div>
        <p class="small">"Give one back" undoes one use, for example when you make an exception.</p>`;
    }

    body += await shopsAdminHtml(c, t);

    body += sec('Requests and picks');
    body += `<form method="post" action="/admin/clients/${c.id}/picks" class="actions inline picks-form">
      <label>Her picks are ready to review<select name="label">${R.REVIEW_PICKS_KINDS.map((k) => `<option>${esc(k)}</option>`).join('')}</select></label>
      <button class="btn sm">Send her the 24-hour countdown</button></form>
      <p class="small">Use this when her seasonal shop, Update or shopping day picks are in Hue &amp; Stripe. She gets an email and a 24-hour countdown in her app. Mini shops have their own button below.</p>`;
    body += reqs.length ? reqs.map((r) => {
      const d = r.details || {};
      const lines = r.kind === 'mini_shop'
        ? `<p><strong>Shopping for:</strong> ${esc(d.what)}</p><p class="small">Occasion or gap: ${esc(d.gap || '-')} · Budget: ${esc(d.budget || '-')} · Timing: ${esc(d.timing || '-')} · Avoid: ${esc(d.avoid || '-')}</p><p class="small">Picks due in Hue &amp; Stripe by ${esc(R.pretty(r.due_on))}</p>`
        : r.kind === 'review_picks' ? '<p class="small">Picks sent to her to review in Hue &amp; Stripe.</p>'
        : `<p><strong>${esc(R.OCCASION_TYPES[d.type]?.label || '')}</strong> on ${esc(R.pretty(d.date))}</p><p class="small">${esc(d.about || '')} ${d.notes ? `· ${esc(d.notes)}` : ''}</p>`;
      const buttons = [];
      if (r.kind === 'mini_shop' && r.status === 'submitted') buttons.push(`<form method="post" action="/admin/requests/${r.id}/picks-ready"><button class="btn sm">Picks are ready</button></form>`);
      if (r.status !== 'done') buttons.push(tick(`/admin/requests/${r.id}/done`, r.status === 'picks_ready' ? 'Ordered' : 'Done').replace('<input type="hidden" name="from" value="list">', ''));
      const status = r.status === 'done' ? 'Done' : r.status === 'picks_ready' ? `With her until ${esc(at(R.picksDeadline(r.picks_ready_at)))}${r.reminder_sent_at ? ' (reminder sent)' : ''}` : 'New';
      return `<div class="card req"><div class="prow"><strong>${esc(R.requestLabel(r))}</strong><span class="small">${status} · ${esc(R.prettyShort(r.created_at.toISOString().slice(0, 10)))}</span></div>${lines}<div class="actions inline">${buttons.join('')}</div></div>`;
    }).join('') : '<p class="small">No requests yet.</p>';

    const { rows: docs } = await db.q('SELECT id, title, url, filename, created_at FROM documents WHERE client_id=$1 ORDER BY created_at DESC', [c.id]);
    // ---------- her activity (she never sees this) ----------
    const act = await activity.summary(c);
    const what = (e) => (e.kind === 'document' ? `Opened ${esc(e.detail || 'a document')}`
      : e.kind === 'offer' ? `Tapped ${esc(e.detail || 'an offer')}`
      : e.kind === 'referral_visit' ? 'A friend opened her referral link'
      : e.kind === 'purchase' ? `Bought ${esc(e.detail || 'something in Kajabi')}` : esc(e.kind));
    body += sec('Her activity');
    body += act.first_in
      ? `<p>First signed in ${esc(when(act.first_in))}. Last in The Lounge ${esc(when(act.last_in))}. Opened it on ${act.days30} ${act.days30 === 1 ? 'day' : 'days'} in the last 30.</p>`
      : '<p>She has not signed in yet. If you sent her invitation more than a few days ago, a quick personal note or a fresh invitation usually does it.</p>';
    body += act.events.length
      ? `<div class="tablewrap"><table><tbody>${act.events.map((e) => `<tr><td class="small" style="width:12em">${esc(when(e.created_at))}</td><td>${what(e)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="small">Documents she opens, offers she taps and friends who open her referral link will show here.</p>';
    body += '<p class="small">Only you see this. Nothing is recorded while you use See her app.</p>';

    body += `<div id="documents"></div>${sec('Her documents')}${req.query.docmsg ? flash(req.query.docmsg, req.query.docok ? 'ok' : 'warn') : ''}`;
    body += docs.length ? `<div class="tablewrap"><table><tbody>${docs.map((d) => `<tr><td><a href="${d.url ? esc(d.url) : `/admin/documents/${d.id}/file`}" target="_blank" rel="noopener">${esc(d.title)}</a><br><span class="small">${d.url ? 'Link' : esc(d.filename || 'File')} · added ${esc(R.prettyShort(d.created_at.toISOString().slice(0, 10)))}</span></td>
      <td><form method="post" action="/admin/documents/${d.id}/delete" onsubmit="return confirm('Remove this document from her app?')"><button class="linkbtn">Remove</button></form></td></tr>`).join('')}</tbody></table></div>` : '<p class="small">Nothing yet. When you add her Style Bible or anything else here, a Documents tab appears in her app.</p>';
    body += `<form method="post" action="/admin/clients/${c.id}/documents" enctype="multipart/form-data" class="grid2">
      <label class="full">Title<input name="title" required maxlength="120" placeholder="Your Personal Style Bible"></label>
      <label>Upload a file<input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.ppt,.pptx,.key,.pages"><span class="small">PDF, image or document, up to ${MAX_MB} MB.</span></label>
      <label>Or paste a link<input name="url" placeholder="https://"><span class="small">For example a Canva or Google Drive link she can open.</span></label>
      <label class="check full"><input type="checkbox" name="notify" value="yes" checked> Email her that it is ready</label>
      <div class="full"><button class="btn">Add to her app</button></div>
    </form>`;

    if (calendar.calendarStatus().connected) {
      const sessions = calendar.sessionsFor(c.email);
      body += sec('Upcoming sessions');
      body += sessions.length
        ? `<div class="tablewrap"><table><tbody>${sessions.map((x) => `<tr><td>${esc(sessionWhen(x.start))}</td><td>${esc(x.title)}</td><td class="small">${esc(sessionHow(x))}${x.inPerson ? `<br>${esc(x.place)}` : ''}</td></tr>`).join('')}</tbody></table></div>`
        : `<p class="small">None found. Sessions show up here and in her app when you add ${esc(c.email)} as a guest on the Google Calendar event.</p>`;
    }
    const refs = await referrals.referralsBy(c.id);
    if (refs.length) {
      body += sec('Friends she referred');
      body += `<div class="tablewrap"><table><tbody>${refs.map((f) => `<tr><td>${esc(f.friend_name || '')}<br><span class="small">${esc(f.friend_email || '')}</span></td>
        <td class="small">${f.reward === 'delivered' ? 'Outfit Refresh delivered' : f.reward === 'earned' ? 'Became a client. Outfit Refresh earned' : 'Interested, booking a call'}</td>
        <td>${f.reward === 'earned' ? `<form method="post" action="/admin/referrals/${f.id}/delivered"><button class="btn sm">Outfit Refresh delivered</button></form>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    }

    body += sec('Her details');
    body += clientForm(c, `/admin/clients/${c.id}`, 'Save changes');

    const calHist = usage.calendarHistory(c);
    if (calHist.length) {
      body += sec('Counted from your calendar');
      body += `<p class="small">These sessions already happened on your Google Calendar, so they count toward her year on their own. There is nothing to log.</p><div class="tablewrap"><table><tbody>${calHist.map((h) => `<tr><td>${esc(R.prettyShort(h.day))}</td><td>${esc(R.ITEM[h.item]?.short || h.item)}</td><td class="small">${esc(h.title)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    if (hist.length) {
      body += sec('History');
      body += `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Item</th><th>Change</th><th>Note</th><th></th></tr></thead><tbody>${hist.map((h) => `
        <tr><td>${esc(R.prettyShort(h.happened_on))}</td><td>${esc(R.ITEM[h.item]?.short || h.item)}</td><td>${h.amount > 0 ? 'Used one' : 'Gave one back'}</td><td class="small">${esc(h.note || '')}</td>
        <td><form method="post" action="/admin/usage/${h.id}/delete" onsubmit="return confirm('Remove this entry?')"><button class="linkbtn">Remove</button></form></td></tr>`).join('')}</tbody></table></div>`;
    }
    res.send(page(req, c.name, body));
  } catch (err) { next(err); }
});

// ---------- Front Row quarters and Updates ----------
const STAGE_NOTE = {
  call: 'Waiting for her call',
  shopping: 'Your turn: shop her picks',
  picks: 'Her 24 hours to choose',
  on_the_way: 'Ordered. Her try-on button opens a week after the order',
  tryon: 'Her try-on button is showing',
  done: 'Complete',
};
function shopActions(s) {
  if (s.stage === 'shopping') return `<form method="post" action="/admin/shops/${s.id}/picks"><button class="btn sm">Picks are ready</button></form>`;
  if (s.stage === 'picks' && s.request_status === 'picks_ready') return tick(`/admin/requests/${s.request_id}/done`, 'Ordered').replace('<input type="hidden" name="from" value="list">', '');
  if (s.stage === 'call' && s.program === 'update') return `<form method="post" action="/admin/shops/${s.id}/call"><button class="btn sm ghost">Intake call done</button></form>`;
  if (s.stage === 'on_the_way' || s.stage === 'tryon') return `<form method="post" action="/admin/shops/${s.id}/tryon"><button class="btn sm ghost">Try-on done</button></form>`;
  return '';
}
const shopDate = (s) => [s.call_done_on && `Call ${R.prettyShort(s.call_done_on)}`, s.ordered_at && `Ordered ${when(s.ordered_at)}`, s.tryon_done_on && `Try-on ${R.prettyShort(s.tryon_done_on)}`].filter(Boolean).join(' · ');

async function shopsAdminHtml(c, t) {
  const list = await shops.listFor(c);
  let html = '';
  if (R.kindOf(c) === 'front_row') {
    html += sec(c.start_date ? `Her Front Row year: ${R.prettyShort(c.start_date)} to ${R.prettyShort(c.end_date)}` : 'Her Front Row year');
    if (!c.start_date) return html + '<p class="small">Add her start date below, and her four quarters fill in.</p>';
    html += `<p class="small">Each quarter: her private hour, then you shop about 5 pieces and style 5 looks, then her try-on. Her private hour and try-on check themselves off once they happen on your Google Calendar with her as a guest. You only click Picks are ready and Ordered, the same as every shop.</p>`;
    html += `<div class="tablewrap"><table><thead><tr><th>Quarter</th><th>Where she is</th><th></th></tr></thead><tbody>${R.frontRowQuarters(c).map((q) => {
      const s = list.find((x) => x.program === 'front_row' && !x.past_year && x.quarter === q.n);
      const started = t >= q.from;
      const where = s ? `${esc(STAGE_NOTE[s.stage])}<br><span class="small">${esc(shopDate(s))}</span>`
        : started ? 'Waiting for her private hour' : `<span class="small">Opens ${esc(R.prettyShort(q.from))}</span>`;
      const act = s ? shopActions(s) : started ? `<form method="post" action="/admin/clients/${c.id}/front-row/${q.n}/call"><button class="btn sm ghost">Private hour done</button></form>` : '';
      return `<tr><td><strong>Quarter ${q.n}</strong><br><span class="small">${esc(R.prettyShort(q.from))} to ${esc(R.prettyShort(q.to))}</span></td><td>${where}</td><td>${act}</td></tr>`;
    }).join('')}</tbody></table></div>`;
    const lastYear = list.filter((x) => x.program === 'front_row' && x.past_year && x.stage !== 'done');
    if (lastYear.length) html += `<p class="small">Still finishing from last year:</p><div class="tablewrap"><table><tbody>${lastYear.map((s) => `<tr><td><strong>Quarter ${s.quarter}</strong></td><td>${esc(STAGE_NOTE[s.stage])}<br><span class="small">${esc(shopDate(s))}</span></td><td>${shopActions(s)}</td></tr>`).join('')}</tbody></table></div>`;
    if (c.end_date && t >= R.addDays(c.end_date, -R.FRONT_ROW_RENEW_DAYS)) {
      html += `<form method="post" action="/admin/clients/${c.id}/front-row/renew" class="actions inline" onsubmit="return confirm('Start her next Front Row year on ${esc(R.prettyShort(c.end_date))}?')"><button class="btn sm ghost">She renewed: start her next year</button></form>
      <p class="small">Her new year starts ${esc(R.prettyShort(c.end_date))}, the day this one ends, and runs 12 months. Her quarters start fresh, and the renewal card leaves her app.</p>`;
    }
    return html;
  }
  const updates = list.filter((s) => s.program === 'update');
  html += sec('The Update');
  html += updates.length ? `<div class="tablewrap"><table><tbody>${updates.map((s) => `<tr><td><strong>Started ${esc(when(s.created_at))}</strong></td><td>${esc(STAGE_NOTE[s.stage])}<br><span class="small">${esc(shopDate(s))}</span></td><td>${shopActions(s)}</td></tr>`).join('')}</tbody></table></div>` : '';
  const open = updates.some((s) => s.stage !== 'done');
  html += open ? '<p class="small">Her intake call and try-on check themselves off once they happen on your Google Calendar with her as a guest. Use the buttons only if one was never on your calendar.</p>'
    : `<form method="post" action="/admin/clients/${c.id}/update-start" class="actions inline"><button class="btn sm ghost">She bought The Update: start it in her app</button></form>
      <p class="small">Her app then walks her through it: her 30-minute intake call, your picks with her 24-hour countdown, and a button to book her try-on a week after you order.</p>`;
  return html;
}

router.post('/clients/:id/front-row/renew', async (req, res, next) => {
  try {
    const r = await shops.renewFrontRow(req.params.id);
    back(res, req.params.id, r ? `Renewed. Her new Front Row year runs ${R.prettyShort(r.start)} to ${R.prettyShort(r.end)}.` : 'Only a Front Row member with an end date can be renewed.');
  } catch (err) { next(err); }
});
router.post('/clients/:id/front-row/:q/call', async (req, res, next) => {
  try {
    const q = Number(req.params.q);
    if ([1, 2, 3, 4].includes(q)) await shops.markCall(req.params.id, 'front_row', q);
    back(res, req.params.id, 'Marked. Her shop for this quarter is on your to-do list.');
  } catch (err) { next(err); }
});
// The Style Refinement's last step: her 10 looks are in her closet, so her package is finished today.
router.post('/clients/:id/refinement-done', async (req, res, next) => {
  try {
    await db.q("UPDATE clients SET end_date=$2 WHERE id=$1 AND level='refinement'", [req.params.id, R.today()]);
    if (req.body && req.body.from === 'list') return res.redirect('/admin');
    back(res, req.params.id, 'Done. Her Style Refinement is complete, and her graduate offers open tomorrow.');
  } catch (err) { next(err); }
});
router.post('/clients/:id/update-start', async (req, res, next) => {
  try {
    await db.q("INSERT INTO shops (client_id, program) VALUES ($1,'update')", [req.params.id]);
    back(res, req.params.id, 'The Update is started in her app.');
  } catch (err) { next(err); }
});
router.post('/shops/:id/call', async (req, res, next) => {
  try {
    const { rows: [s] } = await db.q('UPDATE shops SET call_done_on=COALESCE(call_done_on, $2) WHERE id=$1 RETURNING client_id', [req.params.id, R.today()]);
    s ? back(res, s.client_id, 'Marked. Her shop is on your to-do list.') : res.redirect('/admin');
  } catch (err) { next(err); }
});
router.post('/shops/:id/picks', async (req, res, next) => {
  try {
    const done = await shops.picksReady(req.params.id);
    if (!done) return res.redirect('/admin');
    const c = await db.clientById(done.shop.client_id);
    await send(picksEmail(c, picksWord(done.label)));
    after(req, res, c.id, `${c.name.split(' ')[0]} has been emailed, and her 24-hour countdown has started. She gets a reminder after 20 hours.`);
  } catch (err) { next(err); }
});
router.post('/shops/:id/tryon', async (req, res, next) => {
  try {
    const { rows: [s] } = await db.q('UPDATE shops SET tryon_done_on=COALESCE(tryon_done_on, $2) WHERE id=$1 RETURNING client_id', [req.params.id, R.today()]);
    s ? back(res, s.client_id, 'Try-on marked done.') : res.redirect('/admin');
  } catch (err) { next(err); }
});

const back = (res, id, msg) => res.redirect(`/admin/clients/${id}?msg=${encodeURIComponent(msg)}`);
// Document messages show right next to the upload form, so they are never missed at the top of the page.
const backDoc = (res, id, msg, ok = false) => res.redirect(`/admin/clients/${id}?docmsg=${encodeURIComponent(msg)}${ok ? '&docok=1' : ''}#documents`);

router.post('/clients/:id', async (req, res, next) => {
  try {
    const c = cleanClient(req.body);
    const other = await db.clientByEmail(c.email);
    if (other && String(other.id) !== String(req.params.id)) return back(res, req.params.id, 'Another client already uses that email.');
    // Switching from a year-long package (The Evolution or The Front Row) to one that is not: drop the
    // end date the app filled in on its own (12 months after the start), so she is not marked finished by mistake.
    const before = await db.clientById(req.params.id);
    if (before && R.isYearLong(before.level) && !R.isYearLong(c.level)
      && c.start_date && c.end_date === R.addMonths(c.start_date, 12)) c.end_date = null;
    await db.q('UPDATE clients SET name=$1,email=$2,level=$3,start_date=$4,end_date=$5,payment_status=$6,hue_url=$7,notes=$8,show_evolution=$9,show_voxer=$10 WHERE id=$11',
      [c.name, c.email, c.level, c.start_date, c.end_date, c.payment_status, c.hue_url, c.notes, c.show_evolution, c.show_voxer, req.params.id]);
    back(res, req.params.id, 'Saved.');
  } catch (err) { next(err); }
});

// ---------- documents ----------
router.post('/clients/:id/documents', (req, res, next) => upload.single('file')(req, res, (err) => {
  if (err) return backDoc(res, req.params.id, err.code === 'LIMIT_FILE_SIZE' ? `Not added: that file is over ${MAX_MB} MB. Try a smaller PDF, or paste a link to it instead.` : 'Not added: that upload did not work. Please try again.');
  next();
}), async (req, res, next) => {
  try {
    const c = await db.clientById(req.params.id);
    if (!c) return res.redirect('/admin');
    const title = String(req.body.title || '').trim().slice(0, 120);
    // A link pasted without https:// (www.canva.com/...) still works.
    let url = String(req.body.url || '').trim().replace(/^http:\/\//i, 'https://');
    if (url && !/^https:\/\//i.test(url)) url = /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(url) ? `https://${url}` : '';
    const f = req.file && req.file.size ? req.file : null;
    if (!title || (!f && !url)) return backDoc(res, c.id, 'Not added: give it a title, then upload a file or paste a link.');
    await db.q('INSERT INTO documents (client_id, title, url, filename, mime, data) VALUES ($1,$2,$3,$4,$5,$6)',
      [c.id, title, f ? null : url, f ? f.originalname.slice(0, 200) : null, f ? f.mimetype : null, f ? f.buffer : null]);
    if (req.body.notify === 'yes') {
      const first = String(c.name || '').trim().split(/\s+/)[0];
      send({ to: c.email, subject: `${title} is ready for you`,
        text: `Hi ${first},\n\n${title} is ready for you in The Lounge, under My Documents. It will be there whenever you need it, including on your phone when you are out shopping.\n\n${baseUrl(req)}/documents\n\nWith love,\nMichelle` });
    }
    backDoc(res, c.id, req.body.notify === 'yes' ? `Added, and ${c.email} has an email that it is ready.` : 'Added to her app.', true);
  } catch (err) { next(err); }
});

router.get('/documents/:id/file', async (req, res, next) => {
  try {
    const { rows: [d] } = await db.q('SELECT filename, mime, data FROM documents WHERE id=$1 AND data IS NOT NULL', [req.params.id]);
    if (!d) return res.redirect('/admin');
    sendFile(res, d);
  } catch (err) { next(err); }
});

router.post('/documents/:id/delete', async (req, res, next) => {
  try {
    const { rows: [d] } = await db.q('DELETE FROM documents WHERE id=$1 RETURNING client_id', [req.params.id]);
    d ? back(res, d.client_id, 'Removed from her app.') : res.redirect('/admin');
  } catch (err) { next(err); }
});

function sendFile(res, d) {
  const safe = String(d.filename || 'document').replace(/[^\w.\- ]+/g, '_');
  res.setHeader('Content-Type', d.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${safe}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(d.data);
}

router.post('/clients/:id/invite', async (req, res, next) => {
  try {
    const c = await db.clientById(req.params.id);
    if (c) await sendSignInLink(c.email, baseUrl(req), { invite: true });
    back(res, req.params.id, `Invitation sent to ${c ? c.email : ''}.`);
  } catch (err) { next(err); }
});

router.post('/clients/:id/payment', async (req, res, next) => {
  try {
    const to = req.body.to === 'paused' ? 'paused' : 'active';
    await db.q('UPDATE clients SET payment_status=$1 WHERE id=$2', [to, req.params.id]);
    back(res, req.params.id, to === 'paused' ? 'Paused. Her request forms are locked until you resume her.' : 'Resumed. Her request forms are open again.');
  } catch (err) { next(err); }
});

router.post('/clients/:id/evolve', async (req, res, next) => {
  try {
    const start = R.isValidDate(req.body.start_date) ? req.body.start_date : R.today();
    await db.q("UPDATE clients SET level='evolution_grad', start_date=$1, end_date=$2, payment_status='active' WHERE id=$3", [start, R.addMonths(start, 12), req.params.id]);
    back(res, req.params.id, 'She is now in The Evolution. Her history is still here.');
  } catch (err) { next(err); }
});

router.post('/clients/:id/usage', async (req, res, next) => {
  try {
    const item = R.ITEM[req.body.item] ? req.body.item : null;
    const amount = Number(req.body.amount) === -1 ? -1 : 1;
    if (item) {
      await db.q('INSERT INTO usage (client_id,item,amount,happened_on,note) VALUES ($1,$2,$3,$4,$5)',
        [req.params.id, item, amount, R.isValidDate(req.body.happened_on) ? req.body.happened_on : R.today(), String(req.body.note || '').trim() || null]);
    }
    back(res, req.params.id, amount === 1 ? 'Logged.' : 'Given back.');
  } catch (err) { next(err); }
});

router.post('/usage/:id/delete', async (req, res, next) => {
  try {
    const { rows: [u] } = await db.q('DELETE FROM usage WHERE id=$1 RETURNING client_id', [req.params.id]);
    u ? back(res, u.client_id, 'Entry removed.') : res.redirect('/admin');
  } catch (err) { next(err); }
});

// ---------- requests ----------
// Where to go after a check-off: back to the to-do list when it came from there.
const after = (req, res, id, msg) => (req.body.from === 'list'
  ? res.redirect(`/admin?msg=${encodeURIComponent(msg)}`) : back(res, id, msg));

function picksEmail(c, what) {
  return {
    to: c.email,
    subject: `Your ${what} picks are ready`,
    text: `Hi ${c.name.split(' ')[0]},\n\nYour ${what} picks are waiting for you in your Hue & Stripe closet.${c.hue_url ? `\n\n${c.hue_url}` : ''}\n\nYou have 24 hours to choose. Please put a heart on each piece you would like me to order, and if I asked you about a color, leave a comment next to the heart. You can watch the countdown in your app. Pieces can sell out quickly, and I don't re-source anything that sells out before you choose, so the sooner you decide, the more of your favorites we get. Anything that doesn't work for you once it arrives, you mail back yourself.\n\nWith love,\nMichelle`,
  };
}
const picksWord = R.picksWord;

router.post('/requests/:id/picks-ready', async (req, res, next) => {
  try {
    const { rows: [r] } = await db.q("UPDATE requests SET status='picks_ready', picks_ready_at=now() WHERE id=$1 AND status='submitted' RETURNING *", [req.params.id]);
    if (!r) return res.redirect('/admin');
    const c = await db.clientById(r.client_id);
    await send(picksEmail(c, 'mini shop'));
    after(req, res, r.client_id, `${c.name.split(' ')[0]} has been emailed, and her 24-hour countdown has started. She gets a reminder after 20 hours.`);
  } catch (err) { next(err); }
});

router.post('/clients/:id/picks', async (req, res, next) => {
  try {
    const c = await db.clientById(req.params.id);
    if (!c) return res.redirect('/admin');
    const label = R.REVIEW_PICKS_KINDS.includes(req.body.label) ? req.body.label : R.REVIEW_PICKS_KINDS[0];
    await db.q("INSERT INTO requests (client_id, kind, details, status, picks_ready_at) VALUES ($1,'review_picks',$2,'picks_ready',now())", [c.id, { label }]);
    await send(picksEmail(c, picksWord(label)));
    back(res, c.id, `${c.name.split(' ')[0]} has been emailed, and her 24-hour countdown has started. She gets a reminder after 20 hours.`);
  } catch (err) { next(err); }
});

router.post('/requests/:id/done', async (req, res, next) => {
  try {
    const { rows: [r] } = await db.q("UPDATE requests SET status='done' WHERE id=$1 RETURNING client_id", [req.params.id]);
    if (r) await shops.ordered(req.params.id);
    r ? after(req, res, r.client_id, 'Checked off.') : res.redirect('/admin');
  } catch (err) { next(err); }
});

// ---------- referrals and settings ----------
// See a client's app exactly as she does, without signing in as her.
router.post('/clients/:id/view', async (req, res, next) => {
  try {
    const c = await db.clientById(req.params.id);
    if (!c) return res.redirect('/admin');
    setView(res, c.id);
    res.redirect('/');
  } catch (err) { next(err); }
});
router.post('/view/stop', (req, res) => {
  const id = req.member && req.previewing ? req.member.id : null;
  clearView(res);
  res.redirect(id ? `/admin/clients/${id}` : '/admin');
});

router.post('/referrals/:id/delivered', async (req, res, next) => {
  try {
    const { rows: [f] } = await db.q('SELECT referrer_id FROM referrals WHERE id=$1', [req.params.id]);
    await referrals.markDelivered(req.params.id);
    f ? after(req, res, f.referrer_id, 'Outfit Refresh checked off. She will see it in her app.') : res.redirect('/admin');
  } catch (err) { next(err); }
});

router.get('/settings', async (req, res, next) => {
  try {
    const set = await referrals.getSettings();
    const { rows: offers } = await db.q('SELECT * FROM offers ORDER BY position, id');
    const offerRow = (o) => `<fieldset class="offer-row"><legend>${o.id ? esc(o.name) : 'Add a new offer'}</legend>
      <input type="hidden" name="offer_id" value="${esc(o.id)}">
      <label>Name<input name="offer_name" value="${esc(o.name)}"></label>
      <label>Order<input name="offer_position" type="number" min="1" max="99" value="${esc(o.position)}"></label>
      <label class="full">What it is<textarea name="offer_description" rows="2">${esc(o.description || '')}</textarea></label>
      <label class="full">Link<input name="offer_url" value="${esc(o.url || '')}" placeholder="https://"></label>
      <label>Show<select name="offer_active"><option value="yes" ${o.active ? 'selected' : ''}>Yes</option><option value="no" ${o.active ? '' : 'selected'}>No</option></select></label>
      ${o.id ? `<label class="check"><input type="checkbox" name="offer_remove" value="${esc(o.id)}"> Remove this offer</label>` : '<span></span>'}
    </fieldset>`;
    const field = (key, label, rows, hint) => `<label class="full">${esc(label)}${rows
      ? `<textarea name="${key}" rows="${rows}">${esc(set[key])}</textarea>`
      : `<input name="${key}" value="${esc(set[key])}" placeholder="https://">`}${hint ? `<span class="small">${esc(hint)}</span>` : ''}</label>`;
    const feed = `${baseUrl(req)}/feed/${feedToken()}.ics`;
    const hook = `${baseUrl(req)}/hooks/kajabi/${hookToken()}`;
    const bought = await kajabi.recent(10);
    res.send(page(req, 'Settings', `<a class="back" href="/admin">Back</a><h1>Settings</h1>${flash(req.query.msg)}
      <section class="card"><h2>Your to-dos on your Google Calendar</h2>
        <p>Add this private link to Google Calendar once, and every mini shop due date, Occasion Styling date and 24-hour pick deadline shows up there by itself.</p>
        <p><input readonly value="${esc(feed)}" onclick="this.select()" aria-label="Your private calendar link"></p>
        <p class="small">In Google Calendar on a computer: next to "Other calendars," click the plus sign, choose "From URL," paste this link and click "Add calendar." Google refreshes it every few hours, so a brand new request can take a little while to appear. Keep this link private, because anyone with it can see your client names and dates.</p>
      </section>
      <section class="card"><h2>Kajabi purchases</h2>
        <p>When someone buys The Transformation, The Evolution, The Front Row, The Front Row: Alumni Renewal, The Style Refinement or The Update, Kajabi tells The Lounge through Zapier. The Lounge adds a new client and sends her invitation, starts a renewed year, moves a graduate into The Evolution, or starts The Update, then emails you what it did.</p>
        <p><input readonly value="${esc(hook)}" onclick="this.select()" aria-label="Your private Kajabi purchases address"></p>
        <p class="small">This is the address your Zap sends each purchase to. Keep it private.</p>
        ${bought.length ? `<div class="tablewrap"><table><thead><tr><th>Bought</th><th>What The Lounge did</th></tr></thead><tbody>${bought.map((b) => `<tr><td><strong>${esc(b.name || b.email)}</strong><br><span class="small">${esc(b.offer)} · ${esc(R.prettyShort(b.created_at.toISOString().slice(0, 10)))}</span></td><td>${esc(b.result || 'Working on it')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small">No purchases have come in yet.</p>'}
      </section>
      <form method="post" action="/admin/settings" class="grid2">
        <h2 class="full">Referral page</h2>
        <p class="full small">The words and links a friend sees when a client shares her referral link.</p>
        ${field('call_url', 'Your 15-minute call link', 0, 'Your Calendly link for the MGS 15-Minute Style Possibilities Call.')}
        ${field('intro', 'A short line about you', 2)}
        ${field('transformation_text', 'The Transformation', 3)}
        ${field('transformation_url', 'Link to learn more about The Transformation', 0, 'Optional. Leave empty to hide the button.')}
        ${field('evolution_text', 'The Evolution', 3)}
        ${field('evolution_url', 'Link to learn more about The Evolution', 0, 'Optional. Leave empty to hide the button.')}
        <h2 class="full">Seasonal shops</h2>
        <p class="full small">During these dates, Evolution clients who have not had this season's shop see a note to plan it with you, and Transformation graduates see that the Seasonal Shop is open. Write dates as month-day, so 03-01 is March 1.</p>
        <label>Spring opens<input name="spring_start" value="${esc(set.spring_start)}" pattern="\\d\\d-\\d\\d" placeholder="03-01"></label>
        <label>Spring closes<input name="spring_end" value="${esc(set.spring_end)}" pattern="\\d\\d-\\d\\d" placeholder="04-30"></label>
        <label>Fall opens<input name="fall_start" value="${esc(set.fall_start)}" pattern="\\d\\d-\\d\\d" placeholder="09-01"></label>
        <label>Fall closes<input name="fall_end" value="${esc(set.fall_end)}" pattern="\\d\\d-\\d\\d" placeholder="10-31"></label>
        ${field('seasonal_shop_url', 'Where graduates book or buy a Seasonal Shop', 0, 'Your Kajabi checkout or booking link. Graduates only see the Seasonal Shop note when this is filled in.')}
        <h3 class="full">Priority booking</h3>
        <p class="full small">Evolution clients and Front Row members can book each season before it opens for everyone. On their date, they see an early invitation in their app and get an email. Everyone else sees the season on the opens date above. Leave a date empty and that group waits for the opens date. Front Row members are every client on The Front Row package.</p>
        <label class="full">Priority booking<select name="priority_on"><option value="off" ${set.priority_on !== 'on' ? 'selected' : ''}>Off</option><option value="on" ${set.priority_on === 'on' ? 'selected' : ''}>On: early invitations on the dates below</option></select></label>
        <label>Spring: Evolution clients from<input name="spring_evolution_start" value="${esc(set.spring_evolution_start)}" pattern="\\d\\d-\\d\\d" placeholder="02-15"></label>
        <label>Spring: Front Row members from<input name="spring_front_row_start" value="${esc(set.spring_front_row_start)}" pattern="\\d\\d-\\d\\d" placeholder="02-22"></label>
        <label>Fall: Evolution clients from<input name="fall_evolution_start" value="${esc(set.fall_evolution_start)}" pattern="\\d\\d-\\d\\d" placeholder="08-15"></label>
        <label>Fall: Front Row members from<input name="fall_front_row_start" value="${esc(set.fall_front_row_start)}" pattern="\\d\\d-\\d\\d" placeholder="08-22"></label>
                <label class="full">Email a reminder when each season opens<select name="season_emails"><option value="off" ${set.season_emails !== 'on' ? 'selected' : ''}>Off</option><option value="on" ${set.season_emails === 'on' ? 'selected' : ''}>On: one email per client each season</option></select></label>
        <h2 class="full">The Front Row and The Update</h2>
        <p class="full small">The buttons Front Row members and Update clients see in their app. Each shows only when its link is filled in.</p>
        ${field('front_row_private_hour_url', 'Front Row: book a private hour', 0, 'Your Calendly link for The Front Row: Your Private Hour.')}
        ${field('front_row_tryon_url', 'Front Row: book a virtual try-on', 0, 'Your Calendly link for The Front Row: Virtual Try-On. It shows a week after you click Ordered.')}
        ${field('front_row_call_url', 'Front Row call Zoom link', 0, 'The monthly call shows in her app on the second Thursday of every month, 12 to 2pm ET, with this link.')}
        <div class="full"><strong>Moved or skipped Front Row calls</strong><p class="small">When a call moves, put its usual second-Thursday date on the left and the new date on the right. To skip a month, fill in the left date only. Her app and Sessions tab change right away. Old rows clear themselves a month after the date.</p>
          ${callChangeRows(set.front_row_call_changes)}</div>
        ${field('front_row_renew_url', 'Front Row: alumni renewal link', 0, 'Her last 30 days, she sees a card to renew at the alumni rate. It goes away the day her year ends, and The Front Row then shows on Work With Me at the full price.')}
        ${field('front_row_whatsapp_url', 'Front Row WhatsApp group', 0, 'Front Row members see this button in place of Voxer.')}
        ${field('update_intake_url', 'The Update: book the 30-minute intake call', 0, 'Optional. Leave empty and her app says you will send her a time.')}
        ${field('update_tryon_url', 'The Update: book a virtual try-on', 0, 'Optional. Leave empty and her app asks her to reach out to set it up.')}
        <h2 class="full">Welcome and anniversary</h2>
        <p class="full small">For her first three weeks, her Home tab opens with a Start here card. One year after The Transformation starts, she sees an anniversary note with The Update and The Style Strategy Hour.</p>
        ${field('start_transformation', 'Start here: The Transformation', 4)}
        ${field('start_evolution', 'Start here: The Evolution', 4)}
        ${field('start_front_row', 'Start here: The Front Row', 4)}
        ${field('start_refinement', 'Start here: The Style Refinement', 4)}
        <label class="full">Email her on her one-year anniversary<select name="anniversary_emails"><option value="off" ${set.anniversary_emails !== 'on' ? 'selected' : ''}>Off</option><option value="on" ${set.anniversary_emails === 'on' ? 'selected' : ''}>On: one email, a year after her Transformation starts</option></select></label>
        <h2 class="full">Links in her app</h2>
        ${field('library_url', 'Her program library', 0, 'Where she signs in to the Kajabi programs she owns. Her Home tab ends with "Own any of my courses or products? Log in here."')}
        ${field('review_url', 'Your Google review link', 0, 'In your Google Business Profile, choose "Ask for reviews" and copy the link. Seven days after her Transformation wardrobe appointment, or the day her Evolution year ends, she sees a card asking for a review. It goes away once she opens the link.')}
        <h2 class="full">After a package ends</h2>
        <p class="full small">The app shows these on its own. Evolution clients see a renewal note from 60 days before their year ends until 60 days after. Transformation graduates see The Evolution six weeks after they start. Once a package is finished, both see your other offers below.</p>
        ${field('renew_url', 'Link to renew The Evolution', 0, 'Optional. Leave empty and the renewal note asks her to Voxer you, or to book a call once her year has ended.')}
        <h2 class="full">More ways to work with me</h2>
        <p class="full small">Clients who have finished a package see these, in this order: 1 first, then 2, and so on. When you save, The Lounge numbers them 1, 2, 3 in the order they show, so no two share a number. If two have the same number when you save, the one higher on this list stays first. An offer shows only when it has a link and Show is set to Yes. Fill in the empty row at the bottom to add a new one.</p>
        <div class="full offers-edit">${offers.map((o) => offerRow(o)).join('')}${offerRow({ id: '', name: '', description: '', url: '', active: true, position: offers.length + 1 })}</div>
        <h2 class="full">After-session offer</h2>
        <p class="full small">Set this once. After a matching session on your Google Calendar, the client sees this offer in her app until her own deadline, counted from her session date. You never send it by hand.</p>
        <label class="full">Show the offer<select name="after_offer_on"><option value="off" ${set.after_offer_on !== 'on' ? 'selected' : ''}>Off</option><option value="on" ${set.after_offer_on === 'on' ? 'selected' : ''}>On</option></select></label>
        <label class="full">Headline<input name="after_offer_title" value="${esc(set.after_offer_title)}" placeholder="Book your next session and save"></label>
        ${field('after_offer_text', 'What the offer is', 3, 'For example: 15% off The Evolution when you book within 7 days of your session.')}
        ${field('after_offer_url', 'Link to book or buy', 0, 'Your Kajabi checkout link. The offer only shows when this is filled in.')}
        <label>Discount code (optional)<input name="after_offer_code" value="${esc(set.after_offer_code)}" placeholder="THANKYOU15"></label>
        <label>Days it lasts after her session<input name="after_offer_days" type="number" min="1" max="60" value="${esc(set.after_offer_days)}"></label>
        <label class="full">Which sessions<input name="after_offer_match" value="${esc(set.after_offer_match)}" placeholder="wardrobe, closet"><span class="small">Leave empty for every session. Or list words from your calendar event titles, separated by commas, and only those sessions get the offer.</span></label>
        <div class="full"><button class="btn">Save settings</button></div>
      </form>`));
  } catch (err) { next(err); }
});

router.post('/settings', async (req, res, next) => {
  try {
    const values = {};
    if ('fr_move_from' in req.body) values.front_row_call_changes = callChangesFrom(req.body);
    for (const k of Object.keys(referrals.SETTING_DEFAULTS)) {
      if (!(k in req.body)) continue;
      let v = String(req.body[k] || '').trim();
      if (k.endsWith('_url') && v && !/^https:\/\//i.test(v)) v = '';
      const isPriorityDate = /_(evolution|front_row)_start$/.test(k);
      if (/_(start|end)$/.test(k) && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v) && !(isPriorityDate && v === '')) continue;
      if (k === 'priority_on') v = v === 'on' ? 'on' : 'off';
      if (k === 'season_emails' || k === 'after_offer_on' || k === 'anniversary_emails') v = v === 'on' ? 'on' : 'off';
      if (k === 'after_offer_days') v = String(Math.min(60, Math.max(1, parseInt(v, 10) || 7)));
      if (k === 'after_offer_code') v = v.replace(/\s+/g, '').slice(0, 40);
      values[k] = v;
    }
    await referrals.saveSettings(values);
    await saveOffers(req.body);
    res.redirect('/admin/settings?msg=' + encodeURIComponent('Saved.'));
  } catch (err) { next(err); }
});

// Moved or skipped Front Row calls: one row per change, plus two empty rows to add more.
function callChangeRows(text) {
  const cutoff = R.addDays(R.today(), -31);
  const rows = Object.entries(R.parseCallChanges(text)).filter(([from]) => from >= cutoff).sort();
  rows.push(['', ''], ['', '']);
  return rows.map(([from, to]) => `<div class="grid2 callmove"><label>Usual date<input type="date" name="fr_move_from" value="${esc(from)}"></label><label>Moved to (empty means no call)<input type="date" name="fr_move_to" value="${esc(to)}"></label></div>`).join('');
}
function callChangesFrom(body) {
  const from = [].concat(body.fr_move_from || []);
  const to = [].concat(body.fr_move_to || []);
  return from.map((f, i) => (R.isValidDate(f) ? `${f}>${R.isValidDate(to[i]) ? to[i] : ''}` : '')).filter(Boolean).join('\n');
}

// The offers editor sends one value per row for each field, in the same order.
async function saveOffers(body) {
  const list = (k) => [].concat(body[k] === undefined ? [] : body[k]).map((v) => String(v || '').trim());
  const ids = list('offer_id');
  if (!ids.length) return;
  const names = list('offer_name'), descs = list('offer_description'), urls = list('offer_url'), pos = list('offer_position'), act = list('offer_active');
  const remove = new Set(list('offer_remove'));
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const name = (names[i] || '').slice(0, 80);
    let url = urls[i] || '';
    if (url && !/^https:\/\//i.test(url)) url = '';
    const position = Math.min(99, Math.max(1, parseInt(pos[i], 10) || i + 1));
    const active = act[i] !== 'no';
    const description = (descs[i] || '').slice(0, 600) || null;
    if (id) {
      if (remove.has(id)) await db.q('DELETE FROM offers WHERE id=$1', [id]);
      else if (name) await db.q('UPDATE offers SET name=$2, description=$3, url=$4, active=$5, position=$6 WHERE id=$1', [id, name, description, url || null, active, position]);
    } else if (name) {
      await db.q('INSERT INTO offers (name, description, url, active, position) VALUES ($1,$2,$3,$4,$5)', [name, description, url || null, active, position]);
    }
  }
  // Number them 1, 2, 3 in the order clients see them, so no two share a number.
  await db.q(`UPDATE offers o SET position = r.n FROM (SELECT id, row_number() OVER (ORDER BY position, id) AS n FROM offers) r
    WHERE o.id = r.id AND o.position <> r.n`);
}

// ---------- days off ----------
// Consecutive days with the same note show as one row, like "Dec 22 to Jan 2".
function groupDays(list) {
  const groups = [];
  for (const d of list) {
    const g = groups[groups.length - 1];
    if (g && R.addDays(g.to, 1) === d.day && (g.note || '') === (d.note || '')) g.to = d.day;
    else groups.push({ from: d.day, to: d.day, note: d.note || '' });
  }
  return groups;
}
const span = (g) => (g.from === g.to ? R.pretty(g.from) : `${R.prettyShort(g.from)} to ${R.prettyShort(g.to)}`);

router.get('/days-off', async (req, res, next) => {
  try {
    const t = R.today();
    const { rows } = await db.q('SELECT * FROM days_off WHERE day >= $1 ORDER BY day', [R.addDays(t, -30)]);
    const y = Number(t.slice(0, 4));
    const fed = [...R.federalHolidays(y), ...R.federalHolidays(y + 1)].filter((h) => h.day >= t).slice(0, 11);
    const cal = calendar.calendarStatus();
    const calDays = [...calendar.calendarDays().entries()].filter(([d]) => d >= t).sort().map(([day, note]) => ({ day, note }));

    let calHtml;
    if (!cal.connected) {
      calHtml = `<p class="small">Not connected yet. Once it is, the app reads your Google Calendar and treats any day you are booked Busy all day, or for your whole workday, as a day off.</p>`;
    } else if (cal.error && !cal.fetchedAt) {
      calHtml = `<div class="flash warn">The app could not read your Google Calendar yet (${esc(cal.error)}). Check that the address in Railway is the secret address in iCal format.</div>`;
    } else {
      calHtml = `<p class="small">Checked every 30 minutes${cal.fetchedAt ? `, last at ${esc(cal.fetchedAt.toLocaleTimeString('en-US', { timeZone: process.env.APP_TIMEZONE || 'America/New_York', hour: 'numeric', minute: '2-digit' }))}` : ''}. These are the days your calendar shows you as Busy all day or for your whole workday. Events marked Free and shorter appointments are left alone. To change them, edit your Google Calendar.</p>`
        + (calDays.length ? `<div class="tablewrap"><table><tbody>${groupDays(calDays).map((g) => `<tr><td>${esc(span(g))}</td><td>${esc(g.note)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small">No upcoming days off on that calendar.</p>');
    }

    res.send(page(req, 'Days off', `<a class="back" href="/admin">Back</a><h1>Days off</h1>${flash(req.query.msg)}
      <p>Weekends, US federal holidays, the full days blocked on your Google Calendar and the days you add here are all skipped when the app counts your 5 business days for mini shop picks.</p>
      ${sec('From your Google Calendar')}
      ${calHtml}
      ${sec('Add days off here')}
      <form method="post" action="/admin/days-off" class="grid2"><label>First day<input type="date" name="from" required></label><label>Last day (leave empty for one day)<input type="date" name="to"></label><label class="full">Note<input name="note" placeholder="Vacation"></label><div class="full"><button class="btn">Add days off</button></div></form>
      ${rows.length ? `<div class="tablewrap"><table><tbody>${groupDays(rows).map((g) => `<tr><td>${esc(span(g))}</td><td>${esc(g.note)}</td><td><form method="post" action="/admin/days-off/remove"><input type="hidden" name="from" value="${g.from}"><input type="hidden" name="to" value="${g.to}"><button class="linkbtn">Remove</button></form></td></tr>`).join('')}</tbody></table></div>` : '<p class="small">None added yet.</p>'}
      ${sec('Federal holidays coming up')}
      <div class="tablewrap"><table><tbody>${fed.map((h) => `<tr><td>${esc(R.pretty(h.day))}</td><td>${esc(h.name)}</td></tr>`).join('')}</tbody></table></div>`));
  } catch (err) { next(err); }
});

router.post('/days-off', async (req, res, next) => {
  try {
    const from = req.body.from || req.body.day;
    const to = req.body.to || from;
    if (!R.isValidDate(from) || !R.isValidDate(to) || to < from) return res.redirect('/admin/days-off?msg=' + encodeURIComponent('Please check the dates. The last day needs to be on or after the first day.'));
    if (R.daysBetween(from, to) > 90) return res.redirect('/admin/days-off?msg=' + encodeURIComponent('Please add up to 90 days at a time.'));
    const note = String(req.body.note || '').trim() || null;
    for (let d = from; d <= to; d = R.addDays(d, 1)) {
      await db.q('INSERT INTO days_off (day, note) VALUES ($1,$2) ON CONFLICT (day) DO UPDATE SET note=EXCLUDED.note', [d, note]);
    }
    res.redirect('/admin/days-off');
  } catch (err) { next(err); }
});

router.post('/days-off/remove', async (req, res, next) => {
  try {
    const { from, to } = req.body;
    if (R.isValidDate(from) && R.isValidDate(to)) await db.q('DELETE FROM days_off WHERE day BETWEEN $1 AND $2', [from, to]);
    res.redirect('/admin/days-off');
  } catch (err) { next(err); }
});

module.exports = router;
