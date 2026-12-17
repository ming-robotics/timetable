import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
const sources = await Promise.all([
  readFile(new URL('../src/semester-model.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/semester-store.js', import.meta.url), 'utf8'),
]);
for (const source of sources) runInContext(source, browser);
const { createSemesterStore, SEMESTER_STORAGE_KEY } = runInContext(
  '({ createSemesterStore, SEMESTER_STORAGE_KEY })',
  browser,
);

function memoryStorage() {
  const entries = new Map();
  return {
    getItem(key) { return entries.get(key) ?? null; },
    setItem(key, value) { entries.set(key, value); },
    removeItem(key) { entries.delete(key); },
  };
}

test('a fresh store has no date and a saved Monday survives reopening', () => {
  const storage = memoryStorage();
  const store = createSemesterStore(storage);
  assert.equal(store.load(), '');
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), null);

  assert.equal(store.save('2026-09-07'), '2026-09-07');
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), '2026-09-07');
  assert.equal(createSemesterStore(storage).load(), '2026-09-07');
});

test('clearing the date removes only the semester setting', () => {
  const storage = memoryStorage();
  const courses = 'jxnu-timetable:courses';
  storage.setItem(courses, 'saved courses');
  const store = createSemesterStore(storage);
  store.save('2026-09-07');

  assert.equal(store.save(''), '');
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), null);
  assert.equal(createSemesterStore(storage).load(), '');
  assert.equal(storage.getItem(courses), 'saved courses');
});

test('a non-Monday or malformed submitted date leaves the previous date intact', () => {
  const storage = memoryStorage();
  const store = createSemesterStore(storage);
  store.save('2026-09-07');

  for (const invalid of ['2026-09-08', '2026-02-30', ' 2026-09-07', '2026-9-7', null]) {
    assert.throws(() => store.save(invalid), /请选择第 1 周的周一日期/);
  }
  assert.equal(store.load(), '2026-09-07');
});

test('reading a corrupted value preserves it until a date is saved or cleared', () => {
  const storage = memoryStorage();
  const store = createSemesterStore(storage);
  storage.setItem(SEMESTER_STORAGE_KEY, 'unknown date');
  assert.throws(() => store.load(), /本地学期设置中的日期无效/);
  assert.equal(storage.getItem(SEMESTER_STORAGE_KEY), 'unknown date');
  store.save('2026-09-14');
  assert.equal(store.load(), '2026-09-14');

  storage.setItem(SEMESTER_STORAGE_KEY, '2026-09-08');
  assert.throws(() => store.load(), /本地学期设置中的日期无效/);
  store.save('');
  assert.equal(store.load(), '');
});

test('blocked storage reads and failed replacements or removals report useful errors', () => {
  const storage = memoryStorage();
  const store = createSemesterStore(storage);
  store.save('2026-09-07');

  const fail = () => { throw new Error('storage unavailable'); };
  storage.setItem = fail;
  storage.removeItem = fail;
  assert.throws(() => store.save('2026-09-14'), /无法保存学期设置/);
  assert.throws(() => store.save(''), /无法保存学期设置/);
  assert.equal(store.load(), '2026-09-07');
  storage.getItem = fail;
  assert.throws(() => store.load(), /无法读取学期设置/);
});
