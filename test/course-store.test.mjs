import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
const scripts = await Promise.all([
  readFile(new URL('../src/data/schedule.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/schedule-model.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/course-store.js', import.meta.url), 'utf8'),
]);
for (const script of scripts) runInContext(script, browser);
const { scheduleData, COURSE_STORAGE_KEY, createCourseStore } = runInContext(
  '({ scheduleData, COURSE_STORAGE_KEY, createCourseStore })',
  browser,
);

function memoryStorage() {
  const entries = new Map();
  return {
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, value) { entries.set(key, value); },
  };
}

const newCourse = {
  id: 'local-example',
  name: '半导体工艺',
  day: 0,
  start: 1,
  end: 2,
  firstWeek: 1,
  lastWeek: 16,
};

test('a new store returns copies of the defaults without writing storage', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const initial = store.load();
  assert.deepEqual(Array.from(initial, course => course.id), Array.from(scheduleData.courses, course => course.id));
  initial[0].name = '临时改名';
  assert.equal(store.load()[0].name, scheduleData.courses[0].name);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), null);
});

test('added, edited and deleted courses are reflected after reopening the store', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const [original, removed] = store.load();
  const created = store.save({ ...newCourse, name: '  半导体工艺  ', room: ' 实验大楼中405 ' })
    .find(course => course.id === newCourse.id);
  assert.equal(created.name, newCourse.name);
  assert.equal(created.room, '实验大楼中405');
  assert.equal(created.arranged, false);

  store.save({ ...original, teacher: '新教师' }, original);
  store.remove(removed);
  const reloaded = createCourseStore(storage, scheduleData).load();
  assert.equal(reloaded.length, scheduleData.courses.length);
  assert.equal(reloaded.find(course => course.id === original.id).teacher, '新教师');
  assert.equal(reloaded.some(course => course.id === removed.id), false);
  assert.deepEqual({ ...reloaded.find(course => course.id === newCourse.id) }, { ...created });
});

test('removing all courses retains an empty timetable and removes new records from the delta', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  for (const course of store.save(newCourse)) store.remove(course);
  assert.equal(createCourseStore(storage, scheduleData).load().length, 0);
  const state = JSON.parse(storage.getItem(COURSE_STORAGE_KEY));
  assert.equal(state.version, 1);
  assert.deepEqual(state.edits, []);
  assert.deepEqual(state.deletedIds, Array.from(scheduleData.courses, course => course.id));
});

test('reopening incorporates untouched source updates while preserving user edits and deletions', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const [edited, removed, untouched] = store.load();
  store.save({ ...edited, teacher: '本地教师' }, edited);
  store.remove(removed);
  const changedSchedule = {
    ...scheduleData,
    courses: [
      ...Array.from(scheduleData.courses, course =>
        course.id === untouched.id ? { ...course, name: '新版课名' } : course),
      { ...newCourse, id: 'source-course', name: '新版新增课程' },
    ],
  };
  const courses = createCourseStore(storage, changedSchedule).load();
  assert.equal(courses.find(course => course.id === edited.id).teacher, '本地教师');
  assert.equal(courses.some(course => course.id === removed.id), false);
  assert.equal(courses.find(course => course.id === untouched.id).name, '新版课名');
  assert.equal(courses.find(course => course.id === 'source-course').name, '新版新增课程');
});

test('saving a default course back to its original values clears its override', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const [original] = store.load();
  const [edited] = store.save({ ...original, room: '临时教室' }, original);
  assert.equal(store.save(original, edited)[0].room, original.room);
  assert.deepEqual(JSON.parse(storage.getItem(COURSE_STORAGE_KEY)).edits, []);
});

test('changes reload the latest data and reject stale snapshots and duplicate IDs', () => {
  const storage = memoryStorage();
  const firstStore = createCourseStore(storage, scheduleData);
  const secondStore = createCourseStore(storage, scheduleData);
  const [original, other] = firstStore.load();
  const [edited] = firstStore.save({ ...original, teacher: '教师一' }, original);
  assert.throws(() => secondStore.save({ ...original, teacher: '教师二' }, original), /已被修改或删除/);
  assert.throws(() => secondStore.remove(original), /已被修改或删除/);
  assert.throws(() => secondStore.save({ ...original, id: newCourse.id }, edited), /标识无法更改/);

  const afterOther = secondStore.save({ ...other, teacher: '教师三' }, other);
  assert.equal(afterOther[0].teacher, '教师一');
  assert.equal(afterOther[1].teacher, '教师三');

  firstStore.save(newCourse);
  assert.throws(() => secondStore.save(newCourse), /标识已存在/);
  firstStore.remove(edited);
  assert.throws(() => secondStore.save(original), /标识已存在/);
});

test('a conflicting edit is rejected before persistent data changes', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const [original] = store.load();
  assert.throws(() => store.save({ ...newCourse, start: original.start, end: original.end }), {
    message: new RegExp(original.name),
  });
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), null);
  assert.equal(store.load().length, scheduleData.courses.length);
});

test('corrupt or unsupported storage is reported without discarding stored entries', () => {
  const invalidRecords = [
    '{',
    'null',
    JSON.stringify({ version: 2, edits: [], deletedIds: [] }),
    JSON.stringify({ version: 1, edits: [], deletedIds: ['digital', 'digital'] }),
    JSON.stringify({ version: 1, edits: [newCourse, newCourse], deletedIds: [] }),
    JSON.stringify({ version: 1, edits: [{ ...newCourse, day: 100 }], deletedIds: [] }),
    JSON.stringify({ version: 1, edits: [newCourse], deletedIds: [newCourse.id] }),
  ];
  for (const record of invalidRecords) {
    const storage = memoryStorage();
    storage.setItem(COURSE_STORAGE_KEY, record);
    const store = createCourseStore(storage, scheduleData);
    assert.throws(() => store.load(), /本地课表数据/);
    assert.throws(() => store.save(newCourse), /本地课表数据/);
    assert.equal(storage.getItem(COURSE_STORAGE_KEY), record);
  }
});

test('blocked and failed storage operations report an error while retaining saved data', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  store.save(newCourse);
  const saved = storage.getItem(COURSE_STORAGE_KEY);
  const [original] = store.load();
  storage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => store.remove(original), /无法保存到本地/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), saved);
  assert.equal(store.load().length, scheduleData.courses.length + 1);
  storage.getItem = () => { throw new Error('blocked'); };
  assert.throws(() => store.load(), /无法读取本地课表/);
});
