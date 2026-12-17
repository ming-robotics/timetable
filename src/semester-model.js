const SEMESTER_DAY_MS = 24 * 60 * 60 * 1000;
const campusDateFormatter = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Shanghai',
  calendar: 'iso8601',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function getSemesterDateTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date.getTime();
}

function getSemesterMondayTimestamp(value) {
  const timestamp = getSemesterDateTimestamp(value);
  return timestamp !== null && new Date(timestamp).getUTCDay() === 1 ? timestamp : null;
}

function isSemesterMonday(value) {
  return getSemesterMondayTimestamp(value) !== null;
}

function getCampusDate(now = new Date()) {
  const { year, month, day } = Object.fromEntries(
    campusDateFormatter.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return `${year.padStart(4, '0')}-${month}-${day}`;
}

function getSemesterPosition(firstMonday, today, weekCount) {
  const anchor = getSemesterMondayTimestamp(firstMonday);
  const date = getSemesterDateTimestamp(today);
  if (anchor === null || date === null || !Number.isSafeInteger(weekCount) || weekCount < 1) {
    return { state: 'unset', week: null, day: null };
  }

  // Work with UTC midnights to count calendar days independently of browser time zones.
  const elapsedDays = (date - anchor) / SEMESTER_DAY_MS;
  if (elapsedDays < 0) return { state: 'before', week: null, day: null };
  const week = Math.floor(elapsedDays / 7) + 1;
  if (week > weekCount) return { state: 'after', week: null, day: null };
  return { state: 'active', week, day: elapsedDays % 7 };
}

function getSemesterWeekDates(firstMonday, week) {
  const anchor = getSemesterMondayTimestamp(firstMonday);
  if (anchor === null || !Number.isSafeInteger(week) || week < 1) return [];

  const start = anchor + (week - 1) * 7 * SEMESTER_DAY_MS;
  if (start + 6 * SEMESTER_DAY_MS > Date.parse('9999-12-31T00:00:00Z')) return [];
  return Array.from({ length: 7 }, (_, day) =>
    new Date(start + day * SEMESTER_DAY_MS).toISOString().slice(0, 10));
}
