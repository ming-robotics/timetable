import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
const sources = await Promise.all([
  readFile(new URL('../src/data/schedule.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/schedule-model.js', import.meta.url), 'utf8'),
]);
for (const source of sources) runInContext(source, browser);

const {
  scheduleData,
  getCoursesForWeek,
  getCourseTime,
  formatPeriodRange,
  formatWeekRange,
} = runInContext(
  '({ scheduleData, getCoursesForWeek, getCourseTime, formatPeriodRange, formatWeekRange })',
  browser,
);

test('the displayed periods match the source time table', () => {
  assert.deepEqual(Array.from(scheduleData.periods, ([start, end]) => [start, end]), [
    ['08:00', '08:40'],
    ['08:50', '09:30'],
    ['09:40', '10:20'],
    ['10:30', '11:10'],
    ['11:20', '12:00'],
    ['14:00', '14:40'],
    ['14:50', '15:30'],
    ['15:40', '16:20'],
    ['16:30', '17:10'],
  ]);
  assert.deepEqual(Array.from(scheduleData.evening, ({ start, end, time }) => [
    start, end, ...time,
  ]), [
    [10, 11, '19:00', '20:30'],
    [10, 12, '19:00', '21:20'],
  ]);
});

test('all eight courses retain their source weekday, periods, teachers and rooms', () => {
  const courses = getCoursesForWeek(scheduleData.courses, 0);
  assert.deepEqual(Array.from(courses, course => [
    scheduleData.weekdays[course.day],
    course.name,
    course.group,
    course.teacher,
    course.room,
    course.start,
    course.end,
    getCourseTime(scheduleData.periods, course),
  ]), [
    ['星期一', '数字集成电路设计', '1班', '袁文', '实验大楼中405', 3, 4, '09:40–11:10'],
    ['星期一', '模拟集成电路设计', '1班', '张国平', '实验大楼中403', 6, 7, '14:00–15:30'],
    ['星期二', '机器学习', '1班', '刘刚', '实验大楼中414', 1, 2, '08:00–09:30'],
    ['星期三', '太赫兹研究前沿', '1班', '饶志明', '实验大楼中414', 1, 2, '08:00–09:30'],
    ['星期四', '数学物理方法', '1班', '李钦亮', '实验大楼中223', 4, 5, '10:30–12:00'],
    ['星期四', '硕士研究生思政课（必修）', '16班（专硕）', '黄铭', '惟义楼W7402', 6, 7, '14:00–15:30'],
    ['星期五', '工程英语', '3班', '杨希珍', '惟义楼W4502', 1, 2, '08:00–09:30'],
    ['星期五', '工程伦理', '1班', '胡蕾', '实验大楼中208', 6, 7, '14:00–15:30'],
  ]);
  assert.deepEqual(Array.from(courses.filter(course => course.arranged), course => course.name), [
    '工程英语',
  ]);
});

test('course week and period assignments stay within the timetable and never overlap', () => {
  const { courses, periods, weekdays, weekCount } = scheduleData;
  const inRange = (value, minimum, maximum) => (
    Number.isInteger(value) && value >= minimum && value <= maximum
  );

  for (const course of courses) {
    assert.ok(inRange(course.day, 0, weekdays.length - 1), course.name);
    assert.ok(inRange(course.start, 1, periods.length), course.name);
    assert.ok(inRange(course.end, course.start, periods.length), course.name);
    assert.ok(inRange(course.firstWeek, 1, weekCount), course.name);
    assert.ok(inRange(course.lastWeek, course.firstWeek, weekCount), course.name);
  }

  for (let week = 1; week <= weekCount; week++) {
    const occupied = new Set();
    for (const course of getCoursesForWeek(courses, week)) {
      for (let period = course.start; period <= course.end; period++) {
        const slot = `${course.day}:${period}`;
        assert.ok(!occupied.has(slot), `${course.name} overlaps another course in week ${week}, slot ${slot}`);
        occupied.add(slot);
      }
    }
  }
});

test('engineering ethics appears through week 8 and is excluded from weeks 9–16', () => {
  const { courses, weekCount, selectedCredits } = scheduleData;
  assert.equal(weekCount, 16);
  assert.equal(selectedCredits, 15);

  for (let week = 1; week <= weekCount; week++) {
    const visible = getCoursesForWeek(courses, week);
    assert.equal(visible.length, week <= 8 ? 8 : 7, `week ${week}`);
    assert.equal(visible.some(course => course.name === '工程伦理'), week <= 8);
  }
});

test('week filtering respects both bounds and sorts by weekday and period', () => {
  const laterDay = { day: 3, start: 1, end: 1, firstWeek: 1, lastWeek: 16 };
  const laterPeriod = { day: 1, start: 4, end: 4, firstWeek: 3, lastWeek: 6 };
  const earlierPeriod = { day: 1, start: 2, end: 2, firstWeek: 1, lastWeek: 16 };
  const courses = [laterDay, laterPeriod, earlierPeriod];

  assert.deepEqual(Array.from(getCoursesForWeek(courses, 0)), [earlierPeriod, laterPeriod, laterDay]);
  assert.deepEqual(Array.from(getCoursesForWeek(courses, 2)), [earlierPeriod, laterDay]);
  assert.deepEqual(Array.from(getCoursesForWeek(courses, 3)), [earlierPeriod, laterPeriod, laterDay]);
  assert.deepEqual(Array.from(getCoursesForWeek(courses, 6)), [earlierPeriod, laterPeriod, laterDay]);
  assert.deepEqual(Array.from(getCoursesForWeek(courses, 7)), [earlierPeriod, laterDay]);
  assert.deepEqual(courses, [laterDay, laterPeriod, earlierPeriod]);
});

test('single-period and single-week classes use compact labels without redundant ranges', () => {
  assert.equal(getCourseTime(scheduleData.periods, { start: 3, end: 3 }), '09:40–10:20');
  assert.equal(formatPeriodRange(3), '第 3 节');
  assert.equal(formatPeriodRange(3, 3), '第 3 节');
  assert.equal(formatPeriodRange(3, 4), '第 3–4 节');
  assert.equal(formatWeekRange(3, 3), '第 3 周');
  assert.equal(formatWeekRange(3, 3, { compact: true }), '3周');
  assert.equal(formatWeekRange(3, 6), '第 3–6 周');
  assert.equal(formatWeekRange(3, 6, { compact: true }), '3–6周');
});
