import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
const scripts = await Promise.all([
  readFile(new URL('../src/data/schedule.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/schedule-model.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/semester-model.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/course-backup.js', import.meta.url), 'utf8'),
]);
for (const script of scripts) runInContext(script, browser);
const { scheduleData, createCourseBackup, parseCourseBackup, validateCourseSnapshot } = runInContext(
  '({ scheduleData, createCourseBackup, parseCourseBackup, validateCourseSnapshot })',
  browser,
);

const exportedAt = new Date('2026-12-17T12:00:00.000Z');
const semesterMonday = '2026-11-30';
const eveningCourse = {
  id: 'local-evening',
  name: '量子计算专题',
  group: '研一',
  teacher: '王老师',
  room: '407 教室',
  day: 3,
  start: 10,
  end: 12,
  firstWeek: 2,
  lastWeek: 8,
  theme: 'custom',
  arranged: true,
};

function parseWith(patch) {
  const complete = JSON.parse(createCourseBackup({ courses: [eveningCourse], semesterMonday }, scheduleData, exportedAt));
  return parseCourseBackup(JSON.stringify({ ...complete, ...patch }), scheduleData);
}

test('a v2 backup roundtrips the semester date and edited, added and deleted courses without changing its input', () => {
  const courses = Array.from(scheduleData.courses)
    .filter(course => course.id !== 'analog')
    .map(course => course.id === 'digital'
      ? { ...course, name: '新版数字电路', room: '实验室 & 多媒体教室' }
      : { ...course });
  const ethics = courses.find(course => course.id === 'ethics');
  const laterFriday = { ...ethics, id: 'local-friday', name: '工程设计', firstWeek: 9, lastWeek: 16 };
  courses.push(eveningCourse, laterFriday);
  const original = structuredClone(courses);

  const json = createCourseBackup({ courses, semesterMonday }, scheduleData, exportedAt);
  const raw = JSON.parse(json);
  assert.equal(raw.format, 'jxnu-timetable-backup');
  assert.equal(raw.version, 2);
  assert.equal(raw.exportedAt, exportedAt.toISOString());
  assert.equal(raw.semesterMonday, semesterMonday);
  assert.match(json, /\n  "courses"/);
  const parsed = parseCourseBackup(json, scheduleData);
  assert.equal(parsed.semesterMonday, semesterMonday);
  assert.deepEqual(Array.from(parsed.courses, course => ({ ...course })), raw.courses);
  assert.equal(parsed.courses.find(course => course.id === 'digital').room, '实验室 & 多媒体教室');
  assert.equal(parsed.courses.some(course => course.id === 'analog'), false);
  assert.deepEqual({ ...parsed.courses.find(course => course.id === eveningCourse.id) }, eveningCourse);
  assert.equal(parsed.courses.find(course => course.id === 'local-friday').firstWeek, 9);
  assert.deepEqual(courses, original);
});

test('a v2 backup roundtrips Saturday daytime and Sunday evening courses', () => {
  const saturday = { ...eveningCourse, id: 'saturday', name: '周六课程', day: 5, start: 6, end: 7 };
  const sunday = { ...eveningCourse, id: 'sunday', name: '周日晚课', day: 6 };
  const json = createCourseBackup({ courses: [saturday, sunday], semesterMonday }, scheduleData, exportedAt);
  const parsed = parseCourseBackup(json, scheduleData);
  assert.equal(parsed.semesterMonday, semesterMonday);
  assert.deepEqual(Array.from(parsed.courses, course => ({ ...course })), [saturday, sunday]);
});

test('an empty course snapshot and explicitly unset semester roundtrip with or without a UTF-8 BOM', () => {
  const json = createCourseBackup({ courses: [], semesterMonday: '' }, scheduleData, exportedAt);
  assert.equal(JSON.parse(json).semesterMonday, null);
  for (const source of [json, `\uFEFF${json}`]) {
    const parsed = parseCourseBackup(source, scheduleData);
    assert.equal(parsed.courses.length, 0);
    assert.equal(parsed.semesterMonday, '');
  }
});

test('genuine v1 course-only backups leave the semester unspecified', () => {
  const backup = JSON.stringify({
    format: 'jxnu-timetable-backup',
    version: 1,
    exportedAt: exportedAt.toISOString(),
    courses: [{ ...eveningCourse, unrelated: 'discarded' }],
  });
  const parsed = parseCourseBackup(backup, scheduleData);
  assert.equal(parsed.semesterMonday, undefined);
  assert.deepEqual(Array.from(parsed.courses, course => ({ ...course })), [eveningCourse]);
});

test('v2 rejects missing or invalid semester dates on import and export', () => {
  for (const invalid of [undefined, '2026-12-01', '2026-11-31', '2026-9-7', 20261130, {}, []]) {
    assert.throws(() => parseWith({ semesterMonday: invalid }), /有效的周一/);
    assert.throws(() => createCourseBackup({ courses: [], semesterMonday: invalid }, scheduleData), /有效的周一/);
  }
  assert.throws(() => parseWith({ semesterMonday: '' }), /有效的周一/);
});

test('unknown or missing envelope metadata is rejected before visiting course records', () => {
  assert.throws(() => parseCourseBackup('{', scheduleData), /有效的 JSON/);
  assert.throws(() => parseCourseBackup('[]', scheduleData), /本课表的 JSON 备份/);
  assert.throws(() => parseWith({ format: 'unknown' }), /本课表的 JSON 备份/);
  assert.throws(() => parseWith({ version: 3 }), /不支持.*版本/);
  assert.throws(() => parseWith({ exportedAt: '2026-99-17T12:00:00.000Z' }), /有效的导出时间/);
  assert.throws(() => parseWith({ courses: null }), /课程列表无效/);
});

test('malformed course records and out-of-range day, evening and week values are rejected', () => {
  assert.throws(() => parseWith({ courses: [null] }), /第 1 条课程/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, id: ' invalid' }] }), /标识或属性无效/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, theme: 'custom hidden' }] }), /标识或属性无效/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, arranged: 'true' }] }), /标识或属性无效/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, room: 407 }] }), /须填写文字/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, name: '   ' }] }), /请输入课程名称/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, day: 7 }] }), /有效的上课星期/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, end: 10 }] }), /白天节次或晚间组合/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, lastWeek: 17 }] }), /周内的有效范围/);
});

test('duplicate course IDs and real overlaps are rejected in both export and import', () => {
  const duplicate = [{ ...eveningCourse, day: 1 }, eveningCourse];
  assert.throws(() => validateCourseSnapshot(duplicate, scheduleData), /课程标识重复/);
  assert.throws(() => parseWith({ courses: duplicate }), /课程标识重复/);

  const overlap = [eveningCourse, { ...eveningCourse, id: 'local-other', end: 11, firstWeek: 8, lastWeek: 9 }];
  assert.throws(() => createCourseBackup({ courses: overlap, semesterMonday }, scheduleData), /量子计算专题.*冲突/);
  assert.throws(() => parseWith({ courses: overlap }), /量子计算专题.*冲突/);
});
