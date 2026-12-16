const test = require('node:test');
const assert = require('node:assert');
const { parseIcsDays } = require('../src/calendar');

const ics = (events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join('')}END:VCALENDAR\r\n`;
const ev = (lines) => `BEGIN:VEVENT\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\n`;

test('all-day events, including several days, with Google end date exclusive', () => {
  const days = parseIcsDays(ics([
    ev(['DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261225', 'SUMMARY:Christmas Eve']),
    ev(['DTSTART;VALUE=DATE:20261228', 'DTEND;VALUE=DATE:20270102', 'SUMMARY:Family trip\\, Florida']),
  ]));
  assert.deepStrictEqual(days.map((d) => d.day), ['2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']);
  assert.strictEqual(days[1].note, 'Family trip, Florida');
});

test('timed events use the local date, and cancelled events are skipped', () => {
  const days = parseIcsDays(ics([
    // 11pm Eastern on Jan 5 is Jan 6 in UTC
    ev(['DTSTART:20270106T040000Z', 'DTEND:20270106T045000Z', 'SUMMARY:Late']),
    ev(['DTSTART;TZID=America/New_York:20270110T090000', 'DTEND;TZID=America/New_York:20270110T170000', 'SUMMARY:Out']),
    ev(['DTSTART;VALUE=DATE:20270115', 'STATUS:CANCELLED', 'SUMMARY:Gone']),
  ]), 'America/New_York');
  assert.deepStrictEqual(days.map((d) => d.day), ['2027-01-05', '2027-01-10']);
});

test('folded lines are joined', () => {
  const days = parseIcsDays('BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:2027\r\n 0301\r\nSUMMARY:Spring\r\n  break\r\nEND:VEVENT\r\n');
  assert.deepStrictEqual(days, [{ day: '2027-03-01', note: 'Spring break' }]);
});
