import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
const scripts = await Promise.all([
  readFile(new URL('../src/data/schedule.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/schedule-model.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/course-backup.js', import.meta.url), 'utf8'),
]);
for (const script of scripts) runInContext(script, browser);
const { scheduleData, createCourseBackup, parseCourseBackup, validateCourseSnapshot } = runInContext(
  '({ scheduleData, createCourseBackup, parseCourseBackup, validateCourseSnapshot })',
  browser,
);

const exportedAt = new Date('2026-12-17T12:00:00.000Z');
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
  const complete = JSON.parse(createCourseBackup([eveningCourse], scheduleData, exportedAt));
  return parseCourseBackup(JSON.stringify({ ...complete, ...patch }), scheduleData);
}

test('a backup roundtrips edited, added and deleted courses without changing its input', () => {
  const courses = Array.from(scheduleData.courses)
    .filter(course => course.id !== 'analog')
    .map(course => course.id === 'digital'
      ? { ...course, name: '新版数字电路', room: '实验室 & 多媒体教室' }
      : { ...course });
  const ethics = courses.find(course => course.id === 'ethics');
  const laterFriday = { ...ethics, id: 'local-friday', name: '工程设计', firstWeek: 9, lastWeek: 16 };
  courses.push(eveningCourse, laterFriday);
  const original = structuredClone(courses);

  const json = createCourseBackup(courses, scheduleData, exportedAt);
  const raw = JSON.parse(json);
  assert.equal(raw.format, 'jxnu-timetable-backup');
  assert.equal(raw.version, 1);
  assert.equal(raw.exportedAt, exportedAt.toISOString());
  assert.match(json, /\n  "courses"/);
  const parsed = parseCourseBackup(json, scheduleData);
  assert.deepEqual(Array.from(parsed, course => ({ ...course })), raw.courses);
  assert.equal(parsed.find(course => course.id === 'digital').room, '实验室 & 多媒体教室');
  assert.equal(parsed.some(course => course.id === 'analog'), false);
  assert.deepEqual({ ...parsed.find(course => course.id === eveningCourse.id) }, eveningCourse);
  assert.equal(parsed.find(course => course.id === 'local-friday').firstWeek, 9);
  assert.deepEqual(courses, original);
});

test('an empty course snapshot is valid with or without a UTF-8 BOM', () => {
  const json = createCourseBackup([], scheduleData, exportedAt);
  assert.equal(parseCourseBackup(json, scheduleData).length, 0);
  assert.equal(parseCourseBackup(`\uFEFF${json}`, scheduleData).length, 0);
});

test('unknown or missing envelope metadata is rejected before visiting course records', () => {
  assert.throws(() => parseCourseBackup('{', scheduleData), /有效的 JSON/);
  assert.throws(() => parseCourseBackup('[]', scheduleData), /本课表的 JSON 备份/);
  assert.throws(() => parseWith({ format: 'unknown' }), /本课表的 JSON 备份/);
  assert.throws(() => parseWith({ version: 2 }), /不支持.*版本/);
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
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, day: 5 }] }), /有效的上课星期/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, end: 10 }] }), /白天节次或晚间组合/);
  assert.throws(() => parseWith({ courses: [{ ...eveningCourse, lastWeek: 17 }] }), /周内的有效范围/);
});

test('duplicate course IDs and real overlaps are rejected in both export and import', () => {
  const duplicate = [{ ...eveningCourse, day: 1 }, eveningCourse];
  assert.throws(() => validateCourseSnapshot(duplicate, scheduleData), /课程标识重复/);
  assert.throws(() => parseWith({ courses: duplicate }), /课程标识重复/);

  const overlap = [eveningCourse, { ...eveningCourse, id: 'local-other', end: 11, firstWeek: 8, lastWeek: 9 }];
  assert.throws(() => createCourseBackup(overlap, scheduleData), /量子计算专题.*冲突/);
  assert.throws(() => parseWith({ courses: overlap }), /量子计算专题.*冲突/);
});
