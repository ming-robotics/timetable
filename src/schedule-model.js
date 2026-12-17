function getCoursesForWeek(courses, week) {
  return courses
    .filter(course => week === 0 || (week >= course.firstWeek && week <= course.lastWeek))
    .sort((a, b) => a.day - b.day || a.start - b.start);
}

function getCourseTime(periods, course, evening = []) {
  return formatTimeRange(...getCourseTimeRange(periods, course, evening));
}

function getCourseTimeRange(periods, course, evening = []) {
  if (isDaytimeRange(periods, course)) {
    return [periods[course.start - 1][0], periods[course.end - 1][1]];
  }
  const session = findEveningPeriod(evening, course);
  if (!session) throw new RangeError('该节次组合没有对应的上课时间。');
  return [...session.time];
}

function isDaytimeRange(periods, { start, end }) {
  return Number.isInteger(start) && Number.isInteger(end)
    && start >= 1 && start <= end && end <= periods.length;
}

function findEveningPeriod(evening, { start, end }) {
  return evening.find(session => session.start === start && session.end === end);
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

function isCourseId(id) {
  return typeof id === 'string' && id.length > 0 && id === id.trim();
}

function hasValidCourseMetadata(course) {
  return Boolean(course && isCourseId(course.id)
    && (course.theme === undefined || (typeof course.theme === 'string' && /^[a-z][a-z0-9-]*$/.test(course.theme)))
    && (course.arranged === undefined || typeof course.arranged === 'boolean'));
}

function normalizeCourse(course) {
  return {
    id: course.id,
    name: course.name.trim(),
    group: (course.group ?? '').trim(),
    teacher: (course.teacher ?? '').trim(),
    room: (course.room ?? '').trim(),
    day: course.day,
    start: course.start,
    end: course.end,
    firstWeek: course.firstWeek,
    lastWeek: course.lastWeek,
    theme: course.theme ?? 'custom',
    arranged: course.arranged ?? false,
  };
}

function periodRangesOverlap(first, second) {
  return first.start <= second.end && second.start <= first.end;
}

function isCourseSlotAvailable(slot, dayCourses) {
  return !dayCourses.some(course => periodRangesOverlap(slot, course));
}

function validateCourse(draft, courses, schedule) {
  const { id, name, day, start, end, firstWeek, lastWeek } = draft;
  if (typeof name !== 'string' || !name.trim()) return '请输入课程名称。';
  if (['group', 'teacher', 'room'].some(field => draft[field] !== undefined && typeof draft[field] !== 'string')) {
    return '班级、任课教师和上课地点须填写文字。';
  }
  if (!Number.isInteger(day) || day < 0 || day >= schedule.weekdays.length) {
    return '请选择有效的上课星期。';
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) {
    return '请选择有效的起止节次，结束节次须等于或晚于开始节次。';
  }
  if (!isDaytimeRange(schedule.periods, draft) && !findEveningPeriod(schedule.evening, draft)) {
    return '请选择课表中的白天节次或晚间组合。';
  }
  if (!Number.isInteger(firstWeek) || !Number.isInteger(lastWeek)
      || firstWeek < 1 || lastWeek > schedule.weekCount || firstWeek > lastWeek) {
    return `请选择第 1–${schedule.weekCount} 周内的有效范围，结束周须等于或晚于开始周。`;
  }

  const conflict = courses.find(course => (
    (id == null || course.id !== id)
    && course.day === day
    && periodRangesOverlap(draft, course)
    && firstWeek <= course.lastWeek && course.firstWeek <= lastWeek
  ));
  return conflict ? `上课时间与「${conflict.name}」冲突，请调整节次或周次。` : '';
}

function groupCoursesByPeriod(courses) {
  const groups = [];
  for (const course of [...courses].sort((a, b) => a.start - b.start)) {
    const previous = groups.at(-1);
    if (previous && course.start <= previous.end) {
      previous.end = Math.max(previous.end, course.end);
      previous.courses.push(course);
    } else {
      groups.push({ start: course.start, end: course.end, courses: [course] });
    }
  }
  return groups;
}
