function getCoursesForWeek(courses, week) {
  return courses
    .filter(course => week === 0 || (week >= course.firstWeek && week <= course.lastWeek))
    .sort((a, b) => a.day - b.day || a.start - b.start);
}

function getCourseTime(periods, course) {
  return formatTimeRange(periods[course.start - 1][0], periods[course.end - 1][1]);
}

function formatTimeRange(start, end) {
  return `${start}–${end}`;
}

function formatPeriodRange(start, end = start) {
  const range = start === end ? start : `${start}–${end}`;
  return `第 ${range} 节`;
}

function formatWeekRange(firstWeek, lastWeek = firstWeek, { compact = false } = {}) {
  const range = firstWeek === lastWeek ? firstWeek : `${firstWeek}–${lastWeek}`;
  return compact ? `${range}周` : `第 ${range} 周`;
}
