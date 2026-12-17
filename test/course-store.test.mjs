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
  readFile(new URL('../src/course-store.js', import.meta.url), 'utf8'),
]);
for (const script of scripts) runInContext(script, browser);
const { scheduleData, COURSE_STORAGE_KEY, SEMESTER_STORAGE_KEY, createCourseStore } = runInContext(
  '({ scheduleData, COURSE_STORAGE_KEY, SEMESTER_STORAGE_KEY, createCourseStore })',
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
    assert.throws(() => store.replace([]), /本地课表数据/);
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
  const checkpoint = store.prepareRestore();
  storage.getItem = () => { throw new Error('blocked'); };
  assert.throws(() => store.load(), /无法读取本地课表/);
  assert.throws(() => store.prepareRestore(), /无法读取本地课表/);
  assert.throws(() => store.replace([], checkpoint), /无法读取本地课表/);
});

test('restoring an edited timetable and its semester replaces the destination in one write', () => {
  const source = createCourseStore(memoryStorage(), scheduleData);
  const [changed, missing, retained] = source.load();
  source.save({ ...changed, teacher: '备份中的教师' }, changed);
  source.remove(missing);
  source.save({ ...newCourse, room: '备份中的教室' });
  source.saveSemester('2026-09-07');
  const backup = source.loadBackupSnapshot();
  const storage = memoryStorage();
  const target = createCourseStore(storage, scheduleData);
  target.remove(retained);
  target.save({ ...newCourse, id: 'local-target-only' });
  target.saveSemester('2026-09-14');

  const write = storage.setItem;
  let writes = 0;
  storage.setItem = (key, value) => {
    writes++;
    write(key, value);
  };
  const checkpoint = target.prepareRestore();
  assert.equal(checkpoint.courseCount, target.load().length);
  assert.equal(writes, 0);
  const restored = target.replace(backup.courses, checkpoint, backup.semesterMonday);
  assert.deepEqual(restored, backup.courses);
  assert.equal(writes, 1);
  assert.deepEqual(createCourseStore(storage, scheduleData).loadBackupSnapshot(), backup);
  const state = JSON.parse(storage.getItem(COURSE_STORAGE_KEY));
  assert.deepEqual(state.edits.map(course => course.id), [changed.id, newCourse.id]);
  assert.deepEqual(state.deletedIds, [missing.id]);
  assert.equal(state.semesterMonday, '2026-09-07');
});

test('a courses-only restore leaves both the unified and the older semester setting intact', () => {
  const storage = memoryStorage();
  storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-07');
  const store = createCourseStore(storage, scheduleData);

  store.replace([], store.prepareRestore());
  assert.equal(store.loadSemester(), '2026-09-07');
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), '2026-09-07');

  store.saveSemester('2026-09-14');
  store.replace([newCourse], store.prepareRestore());
  assert.equal(store.loadSemester(), '2026-09-14');
});

test('restoring an explicitly unset semester overrides the older date', () => {
  const storage = memoryStorage();
  storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-07');
  const store = createCourseStore(storage, scheduleData);
  store.replace([newCourse], store.prepareRestore(), '');
  assert.equal(createCourseStore(storage, scheduleData).loadSemester(), '');
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), '2026-09-07');
});

test('restoring an empty backup persists an empty timetable', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const checkpoint = store.prepareRestore();
  assert.equal(checkpoint.courseCount, scheduleData.courses.length);
  assert.equal(store.replace([], checkpoint).length, 0);
  assert.equal(createCourseStore(storage, scheduleData).load().length, 0);
});

test('restoration rejects an outdated preview after a concurrent edit', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const preview = store.prepareRestore();
  const [original] = store.load();
  const afterEdit = createCourseStore(storage, scheduleData).save({ ...original, name: '其他标签页已修改' }, original);
  const saved = storage.getItem(COURSE_STORAGE_KEY);
  assert.throws(() => store.replace([], preview), /本地课表已变更/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), saved);
  assert.deepEqual(store.load(), afterEdit);
});

test('a semester change after preview invalidates the checkpoint', () => {
  const storage = memoryStorage();
  storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-07');
  const store = createCourseStore(storage, scheduleData);
  const legacyPreview = store.prepareRestore();
  storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-14');
  assert.throws(() => store.replace([], legacyPreview, '2026-11-30'), /本地课表已变更/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), null);
  assert.equal(store.loadSemester(), '2026-09-14');

  const preview = store.prepareRestore();
  createCourseStore(storage, scheduleData).saveSemester('2026-09-21');
  const saved = storage.getItem(COURSE_STORAGE_KEY);
  assert.throws(() => store.replace([], preview, '2026-11-30'), /本地课表已变更/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), saved);
  assert.equal(store.loadSemester(), '2026-09-21');
});

test('a confirmed restore can replace malformed or unsupported local data', () => {
  const unsupported = JSON.stringify({ version: 2, edits: [], deletedIds: [], semesterMonday: '2026-09-14' });
  for (const [invalid, date] of [['{', '2026-09-07'], [unsupported, '2026-09-14']]) {
    const storage = memoryStorage();
    storage.setItem(COURSE_STORAGE_KEY, invalid);
    storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-07');
    const store = createCourseStore(storage, scheduleData);
    const checkpoint = store.prepareRestore();
    assert.equal(checkpoint.courseCount, null);
    assert.equal(storage.getItem(COURSE_STORAGE_KEY), invalid);

    assert.throws(() => store.replace([{ ...newCourse, day: 100 }], checkpoint));
    assert.equal(storage.getItem(COURSE_STORAGE_KEY), invalid);
    assert.throws(() => store.replace([newCourse]), /本地课表数据/);
    assert.throws(() => store.replace([newCourse], { courseCount: null }), /本地课表已变更/);
    assert.equal(storage.getItem(COURSE_STORAGE_KEY), invalid);

    const restored = store.replace([newCourse], checkpoint);
    assert.equal(restored.length, 1);
    assert.equal(restored[0].name, newCourse.name);
    assert.deepEqual(createCourseStore(storage, scheduleData).load(), restored);
    assert.equal(store.loadSemester(), date);
  }
});

test('a new corrupt local value invalidates a previous checkpoint', () => {
  const storage = memoryStorage();
  storage.setItem(COURSE_STORAGE_KEY, '{');
  const store = createCourseStore(storage, scheduleData);
  const checkpoint = store.prepareRestore();
  storage.setItem(COURSE_STORAGE_KEY, 'null');
  assert.throws(() => store.replace([], checkpoint), /本地课表已变更/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), 'null');
});

test('invalid backups or failed writes leave the existing timetable intact', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  const current = store.save(newCourse);
  store.saveSemester('2026-09-07');
  const saved = storage.getItem(COURSE_STORAGE_KEY);
  const checkpoint = store.prepareRestore();
  assert.throws(() => store.replace([current[0], current[0]], checkpoint));
  assert.throws(() => store.replace(current, checkpoint, '2026-09-08'), /周一/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), saved);
  storage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => store.replace([], checkpoint, '2026-09-14'), /无法保存到本地/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), saved);
  assert.deepEqual(store.load(), current);
  assert.equal(store.loadSemester(), '2026-09-07');
});
