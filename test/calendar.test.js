const test = require('node:test');
const assert = require('node:assert');
const { parseIcsDays } = require('../src/calendar');

const ics = (events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join('')}END:VCALENDAR\r\n`;
const ev = (lines) => `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;
const days = (list) => list.map((d) => d.day);
const NY = 'America/New_York';

test('busy all-day and multi-day events are days off; Google end dates are exclusive', () => {
  const out = parseIcsDays(ics([
    ev(['DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261225', 'TRANSP:OPAQUE', 'SUMMARY:Christmas Eve']),
    ev(['DTSTART;VALUE=DATE:20261228', 'DTEND;VALUE=DATE:20270101', 'TRANSP:OPAQUE', 'SUMMARY:Family trip\\, Florida']),
  ]), NY);
  assert.deepStrictEqual(days(out), ['2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
  assert.strictEqual(out[1].note, 'Family trip, Florida');
});

test('events marked Free do not count, like Calendly', () => {
  const out = parseIcsDays(ics([
    ev(['DTSTART;VALUE=DATE:20270104', 'DTEND;VALUE=DATE:20270105', 'TRANSP:TRANSPARENT', 'SUMMARY:Pay quarterly taxes']),
  ]), NY);
  assert.deepStrictEqual(out, []);
});

test('a client call does not block the day, but a busy block over the whole workday does', () => {
  const out = parseIcsDays(ics([
    ev(['DTSTART:20270106T190000Z', 'DTEND:20270106T200000Z', 'TRANSP:OPAQUE', 'SUMMARY:Client call']), // 2 to 3pm Eastern
    ev(['DTSTART;TZID=America/New_York:20270107T080000', 'DTEND;TZID=America/New_York:20270107T180000', 'SUMMARY:Photo shoot']),
    ev(['DTSTART;TZID=America/New_York:20270108T120000', 'DTEND;TZID=America/New_York:20270108T180000', 'SUMMARY:Afternoon off']),
  ]), NY);
  assert.deepStrictEqual(days(out), ['2027-01-07']);
});

test('an out-of-office block across several days counts each full workday', () => {
  // Mon 1pm to Thu 5pm Eastern: Monday is only half blocked
  const out = parseIcsDays(ics([
    ev(['DTSTART:20270111T180000Z', 'DTEND:20270114T220000Z', 'SUMMARY:Out of office']),
  ]), NY);
  assert.deepStrictEqual(days(out), ['2027-01-12', '2027-01-13', '2027-01-14']);
});

test('cancelled events are skipped and folded lines are joined', () => {
  const out = parseIcsDays('BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:2027\r\n 0301\r\nSUMMARY:Spring\r\n  break\r\nEND:VEVENT\r\n'
    + 'BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20270302\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\n', NY);
  assert.deepStrictEqual(out, [{ day: '2027-03-01', note: 'Spring break' }]);
});
