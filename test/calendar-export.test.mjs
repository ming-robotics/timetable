import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext({ TextEncoder });
const sources = await Promise.all([
  'data/schedule.js',
  'schedule-model.js',
  'semester-model.js',
  'course-backup.js',
  'calendar-export.js',
].map(file => readFile(new URL(`../src/${file}`, import.meta.url), 'utf8')));
for (const source of sources) runInContext(source, browser);
const { scheduleData, createCalendarExport } = runInContext(
  '({ scheduleData, createCalendarExport })',
  browser,
);

const semesterMonday = '2026-09-07';
const generatedAt = new Date('2026-09-06T23:59:59.987Z');
const singleClass = {
  id: 'early-class',
  name: '早课',
  day: 0,
  start: 1,
  end: 2,
  firstWeek: 1,
  lastWeek: 1,
  room: '实验大楼中405',
};

function exportCalendar(courses, settings = {}) {
  const { monday = semesterMonday, schedule = scheduleData, now = generatedAt } = settings;
  return createCalendarExport({ courses, semesterMonday: monday }, schedule, now);
}

function calendarEvents(content) {
  const unfolded = content.replace(/\r\n[ \t]/g, '');
  return Array.from(unfolded.matchAll(/(?:^|\r\n)BEGIN:VEVENT\r\n([\s\S]*?)\r\nEND:VEVENT(?=\r\n)/g), ([, event]) =>
    Object.fromEntries(event.split('\r\n').map(line => {
      const colon = line.indexOf(':');
      assert.ok(colon > 0, line);
      return [line.slice(0, colon), line.slice(colon + 1)];
    })));
}

test('calendar exports exact teaching occurrences, including the end of engineering ethics in week 8', () => {
  const { content, eventCount } = exportCalendar(scheduleData.courses);
  assert.ok(content.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(content.endsWith('END:VCALENDAR\r\n'));
  assert.match(content, /\r\nVERSION:2\.0\r\n/);
  assert.match(content, /\r\nPRODID:[^\r\n]+\r\n/);
  const events = calendarEvents(content);
  assert.equal(events.length, eventCount);
  assert.equal(eventCount, 120);

  const ethicsStarts = events.filter(event => event.SUMMARY === '工程伦理').map(event => event.DTSTART).sort();
  assert.deepEqual(ethicsStarts, [
    '20260911T060000Z', '20260918T060000Z', '20260925T060000Z', '20261002T060000Z',
    '20261009T060000Z', '20261016T060000Z', '20261023T060000Z', '20261030T060000Z',
  ]);
  const digital = events.filter(event => event.SUMMARY === '数字集成电路设计')
    .sort((a, b) => a.DTSTART.localeCompare(b.DTSTART));
  assert.equal(digital.length, 16);
  assert.equal(digital[0].DTSTART, '20260907T014000Z');
  assert.equal(digital[0].DTEND, '20260907T031000Z');
  assert.equal(digital[0].LOCATION, '实验大楼中405');
  assert.equal(digital.at(-1).DTSTART, '20261221T014000Z');
  assert.equal(digital.at(-1).DTEND, '20261221T031000Z');

  for (const event of events) {
    assert.match(event.DTSTART, /^\d{8}T\d{6}Z$/);
    assert.match(event.DTEND, /^\d{8}T\d{6}Z$/);
    assert.ok(event.DTEND > event.DTSTART, event.SUMMARY);
    assert.equal(event.DTSTAMP, '20260906T235959Z');
  }
});

test('course events use daytime, afternoon and both documented evening time ranges in Shanghai', () => {
  const { content } = exportCalendar([
    singleClass,
    { ...singleClass, id: 'afternoon', name: '下午课程', start: 6, end: 7 },
    { ...singleClass, id: 'short-evening', name: '两节晚课', day: 1, start: 10, end: 11, firstWeek: 2, lastWeek: 2 },
    { ...singleClass, id: 'long-evening', name: '三节晚课', day: 3, start: 10, end: 12 },
  ]);
  const times = Object.fromEntries(calendarEvents(content).map(event => [
    event.SUMMARY, [event.DTSTART, event.DTEND],
  ]));
  assert.deepEqual(times, {
    早课: ['20260907T000000Z', '20260907T013000Z'],
    下午课程: ['20260907T060000Z', '20260907T073000Z'],
    两节晚课: ['20260915T110000Z', '20260915T123000Z'],
    三节晚课: ['20260910T110000Z', '20260910T132000Z'],
  });
});

test('week expansion handles both weekend days across a year boundary, including the previous UTC date', () => {
  const schedule = {
    ...scheduleData,
    periods: [['00:15', '00:55']],
  };
  const { content } = exportCalendar([
    { ...singleClass, day: 4, start: 1, end: 1 },
    { ...singleClass, id: 'saturday', name: '周六课程', day: 5, start: 1, end: 1 },
    { ...singleClass, id: 'sunday', name: '周日课程', day: 6, start: 1, end: 1, lastWeek: 2 },
  ], { schedule, monday: '2026-12-28' });
  const times = calendarEvents(content).map(event => [event.DTSTART, event.DTEND])
    .sort((a, b) => a[0].localeCompare(b[0]));
  assert.deepEqual(times, [
    ['20261231T161500Z', '20261231T165500Z'],
    ['20270101T161500Z', '20270101T165500Z'],
    ['20270102T161500Z', '20270102T165500Z'],
    ['20270109T161500Z', '20270109T165500Z'],
  ]);
});

test('calendar text is escaped, folded by UTF-8 byte length and written with CRLF', () => {
  const prefix = '量子实验课程'.repeat(12);
  const { content } = exportCalendar([{
    ...singleClass,
    id: 'course\nBEGIN:VEVENT,;\\编号',
    name: `${prefix}🧪,专题;一\\组\r\n续行`,
    room: 'A, B;室\\区\r第一行\n第二行',
  }]);
  assert.ok(content.isWellFormed());
  assert.doesNotMatch(content.replace(/\r\n/g, ''), /[\r\n]/);
  const physicalLines = content.split('\r\n').slice(0, -1);
  assert.ok(physicalLines.some(line => line.startsWith(' ')));
  for (const line of physicalLines) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, line);
  }
  assert.equal(physicalLines.filter(line => line === 'BEGIN:VEVENT').length, 1);
  const [event] = calendarEvents(content);
  assert.equal(event.SUMMARY, `${prefix}🧪\\,专题\\;一\\\\组\\n续行`);
  assert.equal(event.LOCATION, 'A\\, B\\;室\\\\区\\n第一行\\n第二行');
});

test('event UIDs distinguish occurrences and remain stable when the export is generated again', () => {
  const courses = [
    { ...singleClass, lastWeek: 2 },
    { ...singleClass, id: 'afternoon', name: '下午课程', start: 6, end: 7 },
  ];
  const first = calendarEvents(exportCalendar(courses).content);
  const second = calendarEvents(exportCalendar(courses, { now: new Date('2026-09-07T00:00:00Z') }).content);
  const uids = first.map(event => event.UID);
  assert.ok(uids.every(uid => typeof uid === 'string' && uid.length > 0));
  assert.equal(new Set(uids).size, 3);
  assert.deepEqual(uids, second.map(event => event.UID));
  assert.notEqual(first[0].DTSTAMP, second[0].DTSTAMP);
});

test('calendar export requires a Monday and at least one course', () => {
  assert.throws(() => exportCalendar([singleClass], { monday: '' }), /学期|周一/);
  assert.throws(() => exportCalendar([singleClass], { monday: '2026-09-08' }), /学期|周一/);
  assert.throws(() => exportCalendar([]), /课程|日程/);
});
