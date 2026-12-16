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

const { parseIcsSessions } = require('../src/calendar');

test('sessions: guests are matched by email, declined guests and cancelled events are left out', () => {
  const list = parseIcsSessions(ics([
    ev(['DTSTART:20270112T190000Z', 'DTEND:20270112T200000Z', 'SUMMARY:Wardrobe appointment',
      'ORGANIZER:mailto:michelle@example.com',
      'ATTENDEE;CN=Sarah;PARTSTAT=ACCEPTED:mailto:Sarah@Example.com',
      'X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij']),
    ev(['DTSTART;TZID=America/New_York:20270105T100000', 'DTEND;TZID=America/New_York:20270105T103000', 'SUMMARY:Quarterly call',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:sarah@example.com', 'ATTENDEE;PARTSTAT=DECLINED:mailto:pat@example.com',
      'LOCATION:https://us02web.zoom.us/j/123456789']),
    ev(['DTSTART:20270120T190000Z', 'SUMMARY:Cancelled', 'STATUS:CANCELLED', 'ATTENDEE:mailto:sarah@example.com']),
    ev(['DTSTART:20270121T190000Z', 'SUMMARY:Dentist']),
  ]));
  assert.deepStrictEqual(list.map((x) => x.title), ['Quarterly call', 'Wardrobe appointment']);
  assert.strictEqual(list[0].start.toISOString(), '2027-01-05T15:00:00.000Z'); // 10am Eastern
  assert.deepStrictEqual(list[0].guests, ['sarah@example.com']);
  assert.strictEqual(list[0].link, 'https://us02web.zoom.us/j/123456789');
  assert.strictEqual(list[1].link, '', 'a Google Meet link is never used');
});

test('summer times convert with daylight saving', () => {
  const [x] = parseIcsSessions(ics([ev(['DTSTART;TZID=America/New_York:20270715T140000', 'SUMMARY:Call', 'ATTENDEE:mailto:a@b.com'])]));
  assert.strictEqual(x.start.toISOString(), '2027-07-15T18:00:00.000Z');
});

const R = require('../src/rules');

test('session lengths follow Michelle\'s list, and color analysis is shorter when virtual', () => {
  assert.strictEqual(R.sessionMinutes('Closet edit with Sarah', true, 60), 300);
  assert.strictEqual(R.sessionMinutes('Wardrobe appointment', false, 60), 180);
  assert.strictEqual(R.sessionMinutes('Initial style consultation', false, 45), 60);
  assert.strictEqual(R.sessionMinutes('Quarterly look-ahead call', false, 60), 30);
  assert.strictEqual(R.sessionMinutes('Look ahead call', false, 60), 30);
  assert.strictEqual(R.sessionMinutes('Color analysis', true, 60), 90);
  assert.strictEqual(R.sessionMinutes('Color analysis results call', false, 90), 60);
  assert.strictEqual(R.sessionMinutes('Coffee chat', false, 45), 45);
  assert.deepStrictEqual([30, 60, 90, 180, 300].map(R.prettyLength), ['30 minutes', '1 hour', '1.5 hours', '3 hours', '5 hours']);
});

test('a Zoom link in the description is found', () => {
  const [x] = parseIcsSessions(ics([ev(['DTSTART:20270203T150000Z', 'SUMMARY:Call', 'ATTENDEE:mailto:a@b.com',
    'DESCRIPTION:Join Zoom Meeting\\nhttps://us06web.zoom.us/j/987?pwd=abc\\n\\nMeeting ID: 987']), ]));
  assert.strictEqual(x.link, 'https://us06web.zoom.us/j/987?pwd=abc');
});

test('an address in the location means in person, with no join link', () => {
  const [home, zoom] = parseIcsSessions(ics([
    ev(['DTSTART:20270201T150000Z', 'SUMMARY:Closet edit', 'ATTENDEE:mailto:a@b.com',
      'LOCATION:12 Elm Street\\, Charlotte\\, NC', 'X-GOOGLE-CONFERENCE:https://meet.google.com/abc']),
    ev(['DTSTART:20270202T150000Z', 'SUMMARY:Color analysis', 'ATTENDEE:mailto:a@b.com', 'LOCATION:https://us02web.zoom.us/j/1']),
  ]));
  assert.strictEqual(home.inPerson, true);
  assert.strictEqual(home.place, '12 Elm Street, Charlotte, NC');
  assert.strictEqual(home.link, '');
  assert.strictEqual(zoom.inPerson, false);
  assert.strictEqual(zoom.link, 'https://us02web.zoom.us/j/1');
  const { sessionHow } = require('../src/views');
  assert.strictEqual(sessionHow(home), 'About 5 hours, in person');
  assert.strictEqual(sessionHow(zoom), 'About 1 hour, on Zoom');
});
