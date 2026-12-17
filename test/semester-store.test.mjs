import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
const sources = await Promise.all([
  readFile(new URL('../src/data/schedule.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/schedule-model.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/semester-model.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/course-store.js', import.meta.url), 'utf8'),
]);
for (const source of sources) runInContext(source, browser);
const { createCourseStore, scheduleData, COURSE_STORAGE_KEY, SEMESTER_STORAGE_KEY } = runInContext(
  '({ createCourseStore, scheduleData, COURSE_STORAGE_KEY, SEMESTER_STORAGE_KEY })',
  browser,
);

function memoryStorage() {
  const entries = new Map();
  return {
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, value) { entries.set(key, value); },
  };
}

test('a fresh store has no date and a saved Monday survives reopening', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  assert.equal(store.loadSemester(), '');
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), null);

  assert.equal(store.saveSemester('2026-09-07'), '2026-09-07');
  assert.equal(createCourseStore(storage, scheduleData).loadSemester(), '2026-09-07');
});

test('a previously separate date is read without rewriting either key', () => {
  const storage = memoryStorage();
  storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-07');
  const store = createCourseStore(storage, scheduleData);

  assert.equal(store.loadSemester(), '2026-09-07');
  assert.equal(store.loadBackupSnapshot().semesterMonday, '2026-09-07');
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), null);
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), '2026-09-07');
});

test('editing or clearing the date preserves course changes and overrides the separate date', () => {
  const storage = memoryStorage();
  storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-07');
  const store = createCourseStore(storage, scheduleData);
  const [original, removed] = store.load();
  store.remove(removed);
  store.saveSemester('2026-09-14');

  const changedCourses = store.save({ ...original, room: '新教室' }, original);
  assert.equal(store.loadSemester(), '2026-09-14');
  assert.equal(store.saveSemester(''), '');
  assert.equal(createCourseStore(storage, scheduleData).loadSemester(), '');
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), '2026-09-07');
  assert.deepEqual(store.load(), changedCourses);
});

test('a non-Monday or malformed submitted date leaves the previous date intact', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  store.saveSemester('2026-09-07');

  for (const invalid of ['2026-09-08', '2026-02-30', ' 2026-09-07', '2026-9-7', null]) {
    assert.throws(() => store.saveSemester(invalid), /请选择第 1 周的周一日期/);
  }
  assert.equal(store.loadSemester(), '2026-09-07');
});

test('reading a corrupted value preserves it until a date is saved or cleared', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  storage.setItem(SEMESTER_STORAGE_KEY, 'unknown date');
  assert.throws(() => store.loadSemester(), /本地学期设置中的日期无效/);
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), 'unknown date');
  store.saveSemester('2026-09-14');
  assert.equal(store.loadSemester(), '2026-09-14');

  const stored = JSON.parse(storage.getItem(COURSE_STORAGE_KEY));
  const corrupt = JSON.stringify({ ...stored, semesterMonday: '2026-09-08' });
  storage.setItem(COURSE_STORAGE_KEY, corrupt);
  assert.throws(() => store.loadSemester(), /本地学期设置中的日期无效/);
  assert.equal(storage.getItem(COURSE_STORAGE_KEY), corrupt);
  assert.equal(store.load().length, scheduleData.courses.length);
  store.saveSemester('');
  assert.equal(store.loadSemester(), '');
});

test('blocked storage reads and failed date writes report useful errors', () => {
  const storage = memoryStorage();
  const store = createCourseStore(storage, scheduleData);
  store.saveSemester('2026-09-07');

  const fail = () => { throw new Error('storage unavailable'); };
  storage.setItem = fail;
  assert.throws(() => store.saveSemester('2026-09-14'), /无法保存学期设置/);
  assert.throws(() => store.saveSemester(''), /无法保存学期设置/);
  assert.equal(store.loadSemester(), '2026-09-07');
  storage.getItem = fail;
  assert.throws(() => store.loadSemester(), /无法读取本地课表/);
});
