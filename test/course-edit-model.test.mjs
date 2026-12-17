import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
for (const path of ['../src/data/schedule.js', '../src/schedule-model.js']) {
  runInContext(await readFile(new URL(path, import.meta.url), 'utf8'), browser);
}
const { scheduleData, validateCourse, getCourseTime, groupCoursesByPeriod, getCoursesForWeek, isCourseSlotAvailable } = runInContext(
  '({ scheduleData, validateCourse, getCourseTime, groupCoursesByPeriod, getCoursesForWeek, isCourseSlotAvailable })',
  browser,
);

const draft = {
  id: 'new-course',
  name: '科研讨论',
  day: 0,
  start: 1,
  end: 2,
  firstWeek: 1,
  lastWeek: 6,
};

test('default courses have distinct stable identities and are valid edits', () => {
  const { courses } = scheduleData;
  assert.deepEqual(Array.from(courses, course => course.id).sort(), [
    'analog', 'digital', 'english', 'ethics', 'machine', 'math', 'politics', 'terahertz',
  ]);
  for (const course of courses) assert.equal(validateCourse(course, courses, scheduleData), '');
});

test('a draft needs a course name, with optional details kept as text', () => {
  assert.equal(validateCourse(draft, [], scheduleData), '');
  assert.match(validateCourse({ ...draft, name: '   ' }, [], scheduleData), /课程名称/);
  assert.match(validateCourse({ ...draft, teacher: 123 }, [], scheduleData), /文字/);
});

test('Saturday and Sunday accept courses, including overlapping clock times on different days', () => {
  const saturday = { ...draft, id: 'saturday', day: 5, start: 10, end: 11 };
  const sunday = { ...draft, id: 'sunday', day: 6, start: 10, end: 12 };
  assert.equal(scheduleData.weekdays[saturday.day], '星期六');
  assert.equal(scheduleData.weekdays[sunday.day], '星期日');
  assert.equal(validateCourse(saturday, [sunday], scheduleData), '');
  assert.equal(validateCourse(sunday, [saturday], scheduleData), '');
  assert.match(validateCourse({ ...sunday, day: saturday.day }, [saturday], scheduleData), /冲突/);
});

test('weekday, period and week inputs must be valid inclusive ranges', () => {
  for (const [change, message] of [
    [{ day: -1 }, /星期/],
    [{ day: 1.5 }, /星期/],
    [{ day: scheduleData.weekdays.length }, /星期/],
    [{ start: 2, end: 1 }, /节次/],
    [{ start: 1.5 }, /节次/],
    [{ start: 0 }, /节次/],
    [{ firstWeek: 0 }, /周/],
    [{ firstWeek: 7 }, /周/],
    [{ lastWeek: scheduleData.weekCount + 1 }, /周/],
    [{ lastWeek: '6' }, /周/],
  ]) {
    assert.match(validateCourse({ ...draft, ...change }, [], scheduleData), message);
  }
});

test('evening edits use the two explicit combinations and their original times', () => {
  const { periods, evening } = scheduleData;
  for (const [end, time] of [[11, '19:00–20:30'], [12, '19:00–21:20']]) {
    const course = { ...draft, start: 10, end };
    assert.equal(validateCourse(course, [], scheduleData), '');
    assert.equal(getCourseTime(periods, course, evening), time);
  }
  for (const [start, end] of [[9, 10], [10, 10], [11, 12], [10, 13]]) {
    const course = { ...draft, start, end };
    assert.match(validateCourse(course, [], scheduleData), /晚间组合/);
    assert.throws(() => getCourseTime(periods, course, evening), /没有对应的上课时间/);
  }
});

test('overlapping periods may be reused in different weeks, with shared edges counted as conflicts', () => {
  const course = { ...draft, id: 'other-course', name: '并行课程', start: 2, end: 4, firstWeek: 6, lastWeek: 10 };
  assert.match(validateCourse(draft, [course], scheduleData), /「并行课程」.*冲突/);
  assert.equal(validateCourse({ ...draft, lastWeek: 5 }, [course], scheduleData), '');
  assert.equal(validateCourse({ ...draft, end: 1 }, [course], scheduleData), '');
  assert.equal(validateCourse({ ...draft, day: 1 }, [course], scheduleData), '');
  assert.equal(validateCourse(draft, [{ ...course, id: draft.id }], scheduleData), '');

  const eveningCourse = { ...course, start: 10, end: 11 };
  const longerEvening = { ...draft, start: 10, end: 12 };
  assert.match(validateCourse(longerEvening, [eveningCourse], scheduleData), /冲突/);
  assert.equal(validateCourse({ ...longerEvening, lastWeek: 5 }, [eveningCourse], scheduleData), '');
});

test('daytime slot availability treats occupied boundaries as overlaps and adjacent periods as free', () => {
  const dayCourses = [{ start: 3, end: 5 }];
  assert.equal(isCourseSlotAvailable({ start: 3, end: 5 }, []), true);
  assert.equal(isCourseSlotAvailable({ start: 3, end: 5 }, dayCourses), false);
  assert.equal(isCourseSlotAvailable({ start: 2, end: 3 }, dayCourses), false);
  assert.equal(isCourseSlotAvailable({ start: 4, end: 4 }, dayCourses), false);
  assert.equal(isCourseSlotAvailable({ start: 5, end: 6 }, dayCourses), false);
  assert.equal(isCourseSlotAvailable({ start: 2, end: 2 }, dayCourses), true);
  assert.equal(isCourseSlotAvailable({ start: 6, end: 6 }, dayCourses), true);
});

test('either evening combination blocks the other only in the displayed weeks that include its course', () => {
  const [shortEvening, longEvening] = scheduleData.evening;
  const courses = [{ ...draft, ...shortEvening, day: 6, firstWeek: 2, lastWeek: 3 }];
  assert.equal(isCourseSlotAvailable(longEvening, getCoursesForWeek(courses, 2)), false);
  assert.equal(isCourseSlotAvailable(longEvening, getCoursesForWeek(courses, 0)), false);
  assert.equal(isCourseSlotAvailable(longEvening, getCoursesForWeek(courses, 4)), true);
  assert.equal(isCourseSlotAvailable(shortEvening, [longEvening]), false);
});

test('each day’s grid groups transitive period overlaps without merging adjacent slots or mutating inputs', () => {
  const courses = [
    { id: 'end', start: 7, end: 8 },
    { id: 'link', start: 3, end: 4 },
    { id: 'mid', start: 4, end: 6 },
    { id: 'begin', start: 1, end: 3 },
    { id: 'adjacent', start: 9, end: 9 },
  ];
  const groups = groupCoursesByPeriod(courses);
  assert.deepEqual(Array.from(groups, ({ start, end, courses: members }) => [
    start, end, Array.from(members, course => course.id),
  ]), [
    [1, 6, ['begin', 'link', 'mid']],
    [7, 8, ['end']],
    [9, 9, ['adjacent']],
  ]);
  assert.deepEqual(courses.map(course => course.id), ['end', 'link', 'mid', 'begin', 'adjacent']);
  assert.equal(groupCoursesByPeriod([]).length, 0);
});
