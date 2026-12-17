import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const browser = createContext();
const script = await readFile(new URL('../src/semester-model.js', import.meta.url), 'utf8');
runInContext(script, browser);
const {
  isSemesterMonday,
  getCampusDate,
  getSemesterPosition,
  getSemesterWeekDates,
} = runInContext('({ isSemesterMonday, getCampusDate, getSemesterPosition, getSemesterWeekDates })', browser);

test('semester starts must be Mondays on valid zero-padded calendar dates', () => {
  assert.equal(isSemesterMonday('2026-12-28'), true);
  assert.equal(isSemesterMonday('2016-02-29'), true);
  assert.equal(isSemesterMonday('0001-01-01'), true);
  for (const invalid of [
    null, '', '2026-12-27', '2026-12-29', '2026-12-28\n', '2026-12-28T00:00:00Z',
    '2026-9-7', '2026-02-30', '2023-02-29', '2026-13-01', '0000-01-03',
  ]) {
    assert.equal(isSemesterMonday(invalid), false, String(invalid));
  }
});

test('the campus date changes at midnight in Shanghai, including a year boundary', () => {
  for (const [instant, expected] of [
    ['2026-09-06T15:59:59.999Z', '2026-09-06'],
    ['2026-09-06T16:00:00.000Z', '2026-09-07'],
    ['2026-12-31T16:00:00.000Z', '2027-01-01'],
  ]) {
    assert.equal(getCampusDate(new Date(instant)), expected);
  }
});

test('the first Monday through the final Sunday belong to the semester', () => {
  const start = '2026-09-07';
  for (const [today, state, week, day] of [
    ['2026-09-06', 'before', null, null],
    ['2026-09-07', 'active', 1, 0],
    ['2026-09-12', 'active', 1, 5],
    ['2026-09-13', 'active', 1, 6],
    ['2026-09-14', 'active', 2, 0],
    ['2026-12-21', 'active', 16, 0],
    ['2026-12-27', 'active', 16, 6],
    ['2026-12-28', 'after', null, null],
  ]) {
    assert.deepEqual({ ...getSemesterPosition(start, today, 16) }, { state, week, day }, today);
  }
});

test('missing or invalid calendar inputs leave the semester unset', () => {
  const unset = { state: 'unset', week: null, day: null };
  for (const args of [
    [null, '2026-09-07', 16],
    ['2026-09-08', '2026-09-07', 16],
    ['2026-09-07', '2026-09-31', 16],
    ['2026-09-07', '2026-09-07', 0],
    ['2026-09-07', '2026-09-07', 1.5],
  ]) {
    assert.deepEqual({ ...getSemesterPosition(...args) }, unset);
  }
});

test('week dates retain seven calendar days across leap day and the year boundary', () => {
  assert.deepEqual([...getSemesterWeekDates('2024-02-26', 1)], [
    '2024-02-26', '2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02', '2024-03-03',
  ]);
  assert.deepEqual([...getSemesterWeekDates('2026-12-28', 1)], [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
  ]);
  assert.deepEqual({ ...getSemesterPosition('2026-12-28', '2027-01-04', 16) }, {
    state: 'active', week: 2, day: 0,
  });
});

test('calendar arithmetic ignores DST changes outside Shanghai and rejects invalid week dates', () => {
  assert.deepEqual([...getSemesterWeekDates('2025-03-03', 2)], [
    '2025-03-10', '2025-03-11', '2025-03-12', '2025-03-13', '2025-03-14', '2025-03-15', '2025-03-16',
  ]);
  assert.deepEqual({ ...getSemesterPosition('2025-03-03', '2025-03-10', 16) }, {
    state: 'active', week: 2, day: 0,
  });
  for (const args of [
    [null, 1], ['2024-02-27', 1], ['2024-02-26', 0], ['2024-02-26', 1.5],
    ['2024-02-26', Number.MAX_SAFE_INTEGER], ['9999-12-27', 1],
  ]) {
    assert.deepEqual([...getSemesterWeekDates(...args)], []);
  }
});
