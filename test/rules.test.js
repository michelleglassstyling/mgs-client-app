const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/rules');

test('end date is 12 months after the start', () => {
  assert.equal(R.addMonths('2026-12-16', 12), '2027-12-16');
  assert.equal(R.addMonths('2028-02-29', 12), '2029-02-28');
});

test('business days skip weekends and federal holidays', () => {
  // Friday Dec 18, 2026 + 5 business days skips the weekend and Christmas (Fri Dec 25)
  assert.equal(R.addBusinessDays('2026-12-18', 5), '2026-12-28');
  // Wednesday Nov 25, 2026: Thanksgiving is Thu Nov 26
  assert.equal(R.addBusinessDays('2026-11-25', 1), '2026-11-27');
});

test('business days skip custom days off', () => {
  assert.equal(R.addBusinessDays('2027-03-01', 1, new Set(['2027-03-02'])), '2027-03-03');
});

test('observed holidays move off weekends', () => {
  // July 4, 2026 is a Saturday, observed Friday July 3
  assert.ok(R.federalHolidays(2026).some((h) => h.day === '2026-07-03'));
});

test('allowances by level', () => {
  const sd = R.allowances('evolution_sd', { mini_shop: 3 });
  assert.equal(sd.find((a) => a.key === 'style_development'), undefined);
  assert.equal(sd.find((a) => a.key === 'mini_shop').left, 1);
  const grad = R.allowances('evolution_grad', {});
  assert.equal(grad.find((a) => a.key === 'style_development'), undefined);
  assert.deepEqual(R.allowances('transformation', {}), []);
});

test('request rules: paused, ended, none left', () => {
  const c = { level: 'evolution_sd', start_date: '2026-12-16', end_date: '2027-12-16', payment_status: 'active' };
  assert.equal(R.requestBlock(c, 'mini_shop', {}, '2027-01-10'), null);
  assert.equal(R.requestBlock({ ...c, payment_status: 'paused' }, 'mini_shop', {}, '2027-01-10'), 'paused');
  assert.equal(R.requestBlock(c, 'mini_shop', {}, '2027-12-17'), 'ended');
  assert.equal(R.requestBlock(c, 'mini_shop', { mini_shop: 4 }, '2027-01-10'), 'none_left');
  assert.equal(R.requestBlock(c, 'mini_shop', {}, '2026-12-01'), 'not_started');
  assert.equal(R.requestBlock({ ...c, level: 'transformation' }, 'mini_shop', {}, '2027-01-10'), 'not_evolution');
});

test('occasion lead times', () => {
  assert.equal(R.occasionCheck('event', '2027-01-27', '2026-12-16').ok, true); // exactly 6 weeks
  assert.equal(R.occasionCheck('event', '2027-01-26', '2026-12-16').ok, false);
  assert.equal(R.occasionCheck('trip_shop', '2027-01-13', '2026-12-16').ok, true); // 4 weeks
  assert.equal(R.occasionCheck('trip_pack', '2026-12-29', '2026-12-16').ok, false); // under 2 weeks
  assert.equal(R.occasionCheck('trip_pack', '2026-12-30', '2026-12-16').ok, true);
});

test('seasonal shop windows and who gets nudged', () => {
  const R = require('../src/rules');
  const win = { spring_start: '03-01', spring_end: '04-30', fall_start: '09-01', fall_end: '10-31' };
  assert.deepStrictEqual(R.openSeason('2027-03-15', win), { season: 'spring', start: '2027-03-01', end: '2027-04-30', everyone: '2027-03-01', priority: false });
  assert.strictEqual(R.openSeason('2027-06-01', win), null);
  assert.strictEqual(R.openSeason('2027-10-31', win).season, 'fall');

  const evo = { level: 'evolution_sd', start_date: '2026-12-01', end_date: '2027-12-01', payment_status: 'active' };
  assert.strictEqual(R.seasonalNudge(evo, 0, 2, '2027-03-10', win).kind, 'evolution');
  assert.strictEqual(R.seasonalNudge(evo, 1, 1, '2027-03-10', win), null, 'already had this season');
  assert.strictEqual(R.seasonalNudge(evo, 0, 0, '2027-09-10', win), null, 'none left');
  assert.strictEqual(R.seasonalNudge({ ...evo, payment_status: 'paused' }, 0, 2, '2027-03-10', win), null);
  assert.strictEqual(R.seasonalNudge(evo, 0, 2, '2027-07-10', win), null, 'between seasons');
  assert.strictEqual(R.seasonalNudge({ ...evo, end_date: '2027-02-01' }, 0, 2, '2027-03-10', win).kind, 'graduate', 'year ended');

  const tr = { level: 'transformation', start_date: '2027-02-20', payment_status: 'active' };
  assert.strictEqual(R.seasonalNudge(tr, 0, 0, '2027-03-10', win), null, 'still in her Transformation');
  assert.strictEqual(R.seasonalNudge({ ...tr, wardrobe_on: '2027-02-01' }, 0, 0, '2027-03-10', win).kind, 'graduate');
});

test('after-session offer: matching sessions, deadline from the session date', () => {
  const R = require('../src/rules');
  const s = (title, iso) => ({ title, start: new Date(iso), end: new Date(iso) });
  const past = [s('Wardrobe appointment', '2027-01-10T20:00:00Z'), s('Closet edit', '2027-01-03T20:00:00Z')];
  const set = { after_offer_on: 'on', after_offer_url: 'https://x.com', after_offer_days: '7', after_offer_match: '' };
  assert.deepStrictEqual(R.afterSessionOffer(past, set, '2027-01-12').lastDay, '2027-01-17');
  assert.strictEqual(R.afterSessionOffer(past, set, '2027-01-18'), null, 'expired');
  assert.strictEqual(R.afterSessionOffer(past, { ...set, after_offer_match: 'closet' }, '2027-01-09').session.title, 'Closet edit');
  assert.strictEqual(R.afterSessionOffer(past, { ...set, after_offer_match: 'closet' }, '2027-01-11'), null, 'closet offer ran out Jan 10');
  assert.strictEqual(R.afterSessionOffer(past, { ...set, after_offer_on: 'off' }, '2027-01-12'), null);
  assert.strictEqual(R.afterSessionOffer(past, { ...set, after_offer_url: '' }, '2027-01-12'), null);
  assert.strictEqual(R.afterSessionOffer([], set, '2027-01-12'), null);
});

test('next steps: renew near the end of an Evolution year, Evolution and more offers for graduates', () => {
  const R = require('../src/rules');
  const evo = { level: 'evolution_grad', start_date: '2026-03-01', end_date: '2027-03-01' };
  assert.deepStrictEqual(R.nextSteps(evo, '2026-12-01'), { renew: false, evolution: false, more: false });
  assert.deepStrictEqual(R.nextSteps(evo, '2027-01-15'), { renew: true, evolution: false, more: false });
  assert.deepStrictEqual(R.nextSteps(evo, '2027-03-20'), { renew: true, evolution: false, more: true });
  assert.deepStrictEqual(R.nextSteps(evo, '2027-06-01'), { renew: false, evolution: false, more: true });
  const tr = { level: 'transformation', start_date: '2027-01-01', wardrobe_on: '2027-02-10' };
  const pick = (x) => ({ evolution: x.evolution, more: x.more });
  assert.deepStrictEqual(pick(R.nextSteps(tr, '2027-02-05')), { evolution: false, more: false }, 'before her wardrobe day');
  assert.deepStrictEqual(pick(R.nextSteps(tr, '2027-02-12')), { evolution: false, more: true }, 'graduated, no Style Bible yet');
  assert.deepStrictEqual(pick(R.nextSteps({ ...tr, bible_on: '2027-02-20' }, '2027-02-20')), { evolution: true, more: true }, 'Style Bible added');
  assert.deepStrictEqual(pick(R.nextSteps(tr, '2027-03-04')), { evolution: false, more: true }, 'no Bible, Voxer still open');
  assert.deepStrictEqual(pick(R.nextSteps(tr, '2027-03-18')), { evolution: true, more: true }, 'no Bible, Voxer weeks are over');
  assert.deepStrictEqual(pick(R.nextSteps({ ...tr, bible_on: '2027-02-20', show_evolution: false }, '2027-03-04')), { evolution: false, more: true }, 'switched off');
  assert.strictEqual(R.nextSteps({ ...evo, show_evolution: false }, '2027-01-15').renew, false, 'no renewal when switched off');
  assert.strictEqual(R.nextSteps(tr, '2027-02-12').voxerUntil, '2027-03-17');
  assert.strictEqual(R.nextSteps({ ...tr, bible_on: '2027-02-20' }, '2027-02-20').voxerUntil, '2027-03-06');
});

test('wardrobe day drives graduation and Voxer', () => {
  const R = require('../src/rules');
  const at = (iso, title) => ({ title, start: new Date(iso) });
  const c = { level: 'transformation', start_date: '2027-01-01' };
  assert.strictEqual(R.wardrobeOn(c, [at('2026-12-01T15:00:00Z', 'Wardrobe - Old'), at('2027-02-10T15:00:00Z', 'Wardrobe Appointment - Sam'), at('2027-02-01T15:00:00Z', 'Closet session')]), '2027-02-10');
  assert.strictEqual(R.wardrobeOn(c, []), null);
  const w = { ...c, wardrobe_on: '2027-02-10' };
  assert.strictEqual(R.voxerUntil(w), '2027-03-17', 'no Style Bible yet: five weeks after the wardrobe day');
  assert.strictEqual(R.voxerUntil({ ...w, bible_on: '2027-02-24' }), '2027-03-10', 'two weeks after the Style Bible');
  assert.strictEqual(R.voxerUntil({ ...w, bible_on: '2028-01-05' }), '2027-04-11', 'a Bible added much later does not reopen Voxer');
  assert.strictEqual(R.voxerOpen({ ...w, bible_on: '2027-02-24' }, '2027-03-10'), true);
  assert.strictEqual(R.voxerOpen({ ...w, bible_on: '2027-02-24' }, '2027-03-11'), false);
  assert.strictEqual(R.isGraduate(c, '2027-03-31'), false, 'no wardrobe on the calendar: 90 days');
  assert.strictEqual(R.isGraduate(c, '2027-04-01'), true);
  assert.strictEqual(R.voxerUntil({ level: 'evolution_sd', start_date: '2027-01-01' }), null);
});

test('calendar sessions count toward the Evolution year', () => {
  const at = (iso, title) => ({ title, start: new Date(iso) });
  const sessions = [
    at('2027-03-10T15:00:00Z', 'Sarah W. Spring Seasonal Shop'),
    at('2027-01-05T15:00:00Z', 'Closet edit with Sarah'),
    at('2027-01-20T17:00:00Z', 'Quarterly look-ahead call'),
    at('2026-11-01T15:00:00Z', 'Closet session'), // before her year started
    at('2027-02-02T15:00:00Z', 'Coffee'),
  ];
  assert.deepEqual(R.calendarUsage(sessions, '2026-12-01', '2027-12-01'), { seasonal_shop: 1, closet_edit: 1, quarterly_call: 1 });
  assert.equal(R.calendarItem('The Update: fall shop'), 'seasonal_shop');
  assert.equal(R.calendarItem('Wardrobe appointment'), null);
});

test('review card timing', () => {
  const w = [{ title: 'Wardrobe appointment', start: new Date('2026-11-10T19:00:00Z'), end: new Date('2026-11-10T22:00:00Z') }];
  const t = { level: 'transformation', start_date: '2026-10-01' };
  assert.equal(R.reviewDue(t, '2026-11-16', w), false);
  assert.equal(R.reviewDue(t, '2026-11-17', w), true);
  assert.equal(R.reviewDue(t, '2027-01-01', []), false);
  assert.equal(R.reviewDue({ level: 'evolution_grad', start_date: '2026-12-01', end_date: '2027-12-01' }, '2027-11-30'), false);
  assert.equal(R.reviewDue({ level: 'evolution_grad', start_date: '2026-12-01', end_date: '2027-12-01' }, '2027-12-01'), true);
});

test('Transformation journey checks itself off', () => {
  const s = (title, iso, extra = {}) => ({ title, start: new Date(iso), end: new Date(iso), ...extra });
  const past = [s('Color analysis', '2026-10-05T15:00:00Z'), s('Initial style consultation', '2026-10-01T15:00:00Z')];
  const upcoming = [s('NO APPOINTMENT - Shopping', '2026-10-20T15:00:00Z', { noAppt: true }), s('Closet session', '2026-10-12T15:00:00Z')];
  const j = R.transformationJourney(past, upcoming, false);
  assert.deepEqual(j.map((x) => x.state), ['done', 'done', 'booked', 'booked', 'ahead', 'ahead']);
  assert.equal(R.transformationJourney([], [], true).pop().state, 'done');
  assert.equal(R.anniversaryDue({ level: 'transformation', start_date: '2026-01-10' }, '2027-01-10'), true);
  assert.equal(R.anniversaryDue({ level: 'transformation', start_date: '2026-01-10' }, '2027-02-10'), false);
  assert.equal(R.startHereDue({ start_date: '2026-12-01' }, '2026-12-21'), true);
  assert.equal(R.startHereDue({ start_date: '2026-12-01' }, '2026-12-22'), false);
});

test('Michelle can switch Voxer off for any client', () => {
  const R = require('../src/rules');
  const c = { level: 'transformation', start_date: '2027-01-01', wardrobe_on: '2027-02-10' };
  assert.strictEqual(R.voxerOpen(c, '2027-02-12'), true);
  assert.strictEqual(R.voxerOpen({ ...c, show_voxer: false }, '2027-02-12'), false);
  assert.strictEqual(R.voxerOpen({ level: 'evolution_sd', start_date: '2027-01-01', show_voxer: false }, '2027-02-12'), false);
});

test('a finished Transformation shows every step done, even with no old events on the calendar', () => {
  const steps = R.transformationJourney([], [], false, true);
  assert.ok(steps.every((x) => x.state === 'done'));
  assert.ok(R.transformationJourney([], [], false, false).every((x) => x.state === 'ahead'));
});

test('about 30 days after her service ends, the after-service offers lead Work With Me', () => {
  const offers = ['The Update', 'Glam', 'The Outfit Refresh', 'The Style Strategy Hour', 'The Front Row', 'The Style Lab', 'The Style Expansion', 'Elevae Activated'].map((name) => ({ name }));
  const names = (list) => list.map((o) => o.name);
  assert.deepStrictEqual(names(R.orderOffers(offers, true)), ['The Front Row', 'Elevae Activated', 'The Style Lab', 'The Update', 'The Style Expansion', 'The Outfit Refresh', 'The Style Strategy Hour', 'Glam']);
  assert.deepStrictEqual(names(R.orderOffers(offers, false)), names(offers));
  const past = { level: 'transformation', start_date: '2025-03-01' };
  assert.strictEqual(R.afterServiceOrder(past, '2026-12-16'), true, 'past client');
  const tr = { level: 'transformation', start_date: '2027-01-01', wardrobe_on: '2027-02-10', bible_on: '2027-02-20' };
  assert.strictEqual(R.serviceEndedOn(tr), '2027-03-06', 'Voxer closes two weeks after the Style Bible');
  assert.strictEqual(R.afterServiceOrder(tr, '2027-04-04'), false);
  assert.strictEqual(R.afterServiceOrder(tr, '2027-04-05'), true);
  const evo = { level: 'evolution_grad', start_date: '2026-01-01', end_date: '2026-12-31' };
  assert.strictEqual(R.afterServiceOrder(evo, '2027-01-29'), false);
  assert.strictEqual(R.afterServiceOrder(evo, '2027-01-30'), true);
});

test('an end date on a Transformation client marks her finished once it passes', () => {
  const megan = { level: 'transformation', start_date: '2026-10-01', end_date: '2026-10-31' };
  assert.strictEqual(R.isGraduate(megan, '2026-10-31'), false);
  assert.strictEqual(R.isGraduate(megan, '2026-11-01'), true);
  assert.strictEqual(R.nextSteps(megan, '2026-12-16').more, true, 'Work With Me shows');
  assert.strictEqual(R.voxerOpen(megan, '2026-11-01'), false, 'Voxer closes at her end date');
  assert.strictEqual(R.afterServiceOrder(megan, '2026-11-29'), false);
  assert.strictEqual(R.afterServiceOrder(megan, '2026-11-30'), true, 'about 30 days after her end date');
  assert.strictEqual(R.isGraduate({ level: 'transformation', start_date: '2026-10-01' }, '2026-12-16'), false, 'no end date: waits for her wardrobe day');
});

test('an Evolution year that ended: no My Year, Voxer closed', () => {
  const jennie = { level: 'evolution_grad', start_date: '2024-12-01', end_date: '2025-11-30' };
  assert.strictEqual(R.yearEnded(jennie, '2025-11-30'), false);
  assert.strictEqual(R.yearEnded(jennie, '2026-12-16'), true);
  assert.strictEqual(R.voxerOpen(jennie, '2025-11-30'), true);
  assert.strictEqual(R.voxerOpen(jennie, '2025-12-01'), false);
  assert.strictEqual(R.yearEnded({ level: 'transformation', start_date: '2024-01-01', end_date: '2024-03-01' }, '2026-12-16'), false, 'Transformation has no My Year');
});

test('priority booking opens early for Evolution and Front Row', () => {
  const win = { spring_start: '03-01', spring_end: '04-30', fall_start: '09-01', fall_end: '10-31',
    priority_on: 'on', spring_evolution_start: '02-15', spring_front_row_start: '02-22', fall_evolution_start: '', fall_front_row_start: '' };
  assert.strictEqual(R.openSeason('2027-02-20', win), null, 'everyone else waits');
  const early = R.openSeason('2027-02-20', win, ['evolution']);
  assert.strictEqual(early.priority, true);
  assert.strictEqual(early.everyone, '2027-03-01');
  assert.strictEqual(R.openSeason('2027-02-20', win, ['front_row']), null, 'Front Row starts 02-22');
  assert.strictEqual(R.openSeason('2027-02-23', win, ['front_row']).priority, true);
  assert.strictEqual(R.openSeason('2027-03-05', win, ['front_row']).priority, false, 'open to all now');
  assert.strictEqual(R.openSeason('2027-08-25', win, ['evolution']), null, 'no fall priority date set');
  assert.strictEqual(R.openSeason('2027-02-20', { ...win, priority_on: 'off' }, ['evolution']), null, 'switched off');
  const evo = { level: 'evolution_sd', start_date: '2026-06-01', end_date: '2027-06-01', payment_status: 'active' };
  assert.deepStrictEqual(R.priorityTiers(evo, '2027-02-20'), ['evolution']);
  assert.deepStrictEqual(R.priorityTiers({ level: 'front_row', start_date: '2027-01-10', end_date: '2028-01-10' }, '2027-02-20'), ['front_row']);
  assert.deepStrictEqual(R.priorityTiers({ level: 'front_row', start_date: '2025-01-10', end_date: '2026-01-10' }, '2027-02-20'), [], 'year over');
  assert.deepStrictEqual(R.priorityTiers({ level: 'transformation' }, '2027-02-20'), []);
  const n = R.seasonalNudge(evo, 0, 2, '2027-02-20', win);
  assert.strictEqual(n.kind, 'evolution'); assert.strictEqual(n.priority, true);
  const fr = R.seasonalNudge({ level: 'front_row', start_date: '2027-01-10', end_date: '2028-01-10' }, 0, 0, '2027-02-23', win);
  assert.strictEqual(fr.kind, 'graduate'); assert.strictEqual(fr.priority, true);
});

test('Front Row quarters, calls and package rules', () => {
  const c = { level: 'front_row', start_date: '2026-12-18', end_date: '2027-12-18' };
  const q = R.frontRowQuarters(c);
  assert.deepStrictEqual(q.map((x) => [x.from, x.to]), [['2026-12-18', '2027-03-17'], ['2027-03-18', '2027-06-17'], ['2027-06-18', '2027-09-17'], ['2027-09-18', '2027-12-17']]);
  assert.strictEqual(R.currentQuarter(c, '2027-04-01').n, 2);
  assert.strictEqual(R.secondThursday(2027, 1), '2027-01-14');
  assert.strictEqual(R.nextFrontRowCall('2026-12-18'), '2027-01-14', 'December call already passed');
  assert.strictEqual(R.nextFrontRowCall('2027-01-14'), '2027-01-14');
  assert.strictEqual(R.voxerOpen(c, '2027-01-01'), false, 'WhatsApp instead');
  assert.strictEqual(R.yearEnded(c, '2027-12-19'), true);
  assert.strictEqual(R.isGraduate(c, '2027-06-01'), false);
  assert.strictEqual(R.anniversaryDue(c, '2027-12-20'), false);
  assert.deepStrictEqual(R.nextSteps(c, '2027-06-01'), { renew: false, evolution: false, more: false });
  assert.deepStrictEqual(R.nextSteps(c, '2027-10-20'), { renew: false, evolution: false, more: false }, '59 days out: too early');
  assert.deepStrictEqual(R.nextSteps(c, '2027-11-20'), { renew: true, evolution: false, more: false }, 'last 30 days');
  assert.deepStrictEqual(R.nextSteps(c, '2027-12-19'), { renew: false, evolution: false, more: true }, 'year over: full price on Work With Me');
  assert.strictEqual(R.serviceEndedOn(c), '2027-12-18');
  assert.deepStrictEqual(R.frontRowCallDates('2026-12-18', 4, '2027-02-11>2027-02-18\n2027-03-11>'), ['2027-01-14', '2027-02-18', '2027-04-08', '2027-05-13']);
  assert.strictEqual(R.nextFrontRowCall('2027-01-15', '2027-01-14>2027-01-21'), '2027-01-21', 'a call moved later in the month still shows');
  const ref = { level: 'refinement', start_date: '2026-09-01', end_date: '2026-11-01' };
  assert.strictEqual(R.isGraduate(ref, '2026-11-02'), true);
  assert.strictEqual(R.nextSteps(ref, '2026-11-02').more, true);
  assert.strictEqual(R.voxerOpen(ref, '2026-10-01'), false);
});

test('shop stages from call to try-on', () => {
  const now = new Date('2027-03-10T12:00:00Z');
  assert.strictEqual(R.shopStage({}, now), 'call');
  assert.strictEqual(R.shopStage({ call_done_on: '2027-03-01' }, now), 'shopping');
  assert.strictEqual(R.shopStage({ call_done_on: '2027-03-01', request_id: 4 }, now), 'picks');
  assert.strictEqual(R.shopStage({ call_done_on: '2027-03-01', request_id: 4, ordered_at: '2027-03-05T12:00:00Z' }, now), 'on_the_way');
  assert.strictEqual(R.shopStage({ call_done_on: '2027-03-01', request_id: 4, ordered_at: '2027-03-02T12:00:00Z' }, now), 'tryon');
  assert.strictEqual(R.shopStage({ call_done_on: '2027-03-01', request_id: 4, ordered_at: '2027-03-02T12:00:00Z', tryon_done_on: '2027-03-09' }, now), 'done');
  assert.ok(R.isShopCall('front_row', 'The Front Row: Your Private Hour'));
  assert.ok(!R.isShopCall('update', 'The Update try-on'));
  assert.ok(R.isShopCall('update', 'The Update intake call'));
  assert.ok(R.isTryOn('The Front Row: Virtual Try-On'));
  assert.strictEqual(R.picksWord('Front Row'), 'Front Row');
  assert.strictEqual(R.picksWord('The Update'), 'Update');
  assert.strictEqual(R.picksWord('Seasonal shop'), 'seasonal shop');
});

test('The Style Refinement steps', () => {
  const at = (d, title) => ({ title, start: new Date(d), end: new Date(d) });
  const ids = (steps) => steps.map((x) => `${x.key}:${x.state}`).join(' ');
  assert.strictEqual(ids(R.refinementJourney([], [], false)), 'develop:ahead closet:ahead looks:ahead');
  assert.strictEqual(ids(R.refinementJourney([at('2027-01-05', 'Color analysis with Ann')], [at('2027-02-01', 'Closet session: Ann')], false)), 'develop:done closet:booked looks:ahead');
  assert.strictEqual(ids(R.refinementJourney([at('2027-01-05', 'Style code session'), at('2027-02-01', 'Closet session')], [], false)), 'develop:done closet:done looks:ahead');
  assert.strictEqual(ids(R.refinementJourney([], [], true)), 'develop:done closet:done looks:done');
  assert.deepStrictEqual(R.nextSteps({ level: 'refinement', start_date: '2027-01-01', end_date: '2027-03-01' }, '2027-03-02'), { renew: false, evolution: false, more: true });
});

test('Kajabi purchases: which package and what to do', () => {
  const P = R.kajabiPackage;
  assert.strictEqual(P('The TRANSFORMATION '), 'transformation');
  assert.strictEqual(P('The Transformation - Deposit'), 'transformation');
  assert.strictEqual(P('The EVOLUTION (12 Monthly Payments)'), 'evolution');
  assert.strictEqual(P('The Front Row: Your Year-Round Style Advisory Board'), 'front_row');
  assert.strictEqual(P('The Front Row: Alumni Renewal'), 'front_row_renew');
  assert.strictEqual(P('The Front Row: Lifetime Masterclasses'), null);
  assert.strictEqual(P('The Style Refinement'), 'refinement');
  assert.strictEqual(P('The UPDATE package'), 'update');
  assert.strictEqual(P('The Style Lab: Put Outfits Together Like a Stylist'), null);
  assert.strictEqual(P('Styled for Stage'), null);

  const t = '2027-03-01';
  const plan = R.kajabiPlan;
  assert.deepStrictEqual(plan('front_row', null, t), { action: 'new', level: 'front_row', start: t });
  assert.deepStrictEqual(plan('evolution', null, t), { action: 'new', level: 'evolution_sd', start: t });
  assert.deepStrictEqual(plan(null, null, t), { action: 'ignore' });
  assert.deepStrictEqual(plan('update', null, t), { action: 'tell', why: 'not_in_lounge' });
  const fr = { level: 'front_row', start_date: '2026-03-20', end_date: '2027-03-20' };
  assert.deepStrictEqual(plan('front_row_renew', fr, t), { action: 'renew', level: 'front_row', start: '2027-03-20' }, 'renews from her end date');
  assert.deepStrictEqual(plan('front_row_renew', fr, '2027-01-01'), { action: 'tell', why: 'too_early' });
  assert.deepStrictEqual(plan('front_row', { ...fr, end_date: '2027-02-01' }, t), { action: 'renew', level: 'front_row', start: t }, 'came back after her year ended');
  assert.deepStrictEqual(plan(null, fr, t), { action: 'note' });
  const tr = { level: 'transformation', start_date: '2027-02-20', end_date: null };
  assert.deepStrictEqual(plan('transformation', tr, t), { action: 'note' }, 'deposit, then the balance');
  assert.deepStrictEqual(plan('evolution', tr, t), { action: 'change', level: 'evolution_grad', start: t });
  assert.deepStrictEqual(plan('update', tr, t), { action: 'update' });
  const ref = { level: 'refinement', start_date: '2026-10-01', end_date: null };
  assert.deepStrictEqual(plan('front_row', ref, t), { action: 'tell', why: 'active', level: 'front_row' });
  assert.deepStrictEqual(plan('front_row', { ...ref, end_date: '2027-01-15' }, t), { action: 'change', level: 'front_row', start: t });
});
