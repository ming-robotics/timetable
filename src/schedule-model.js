function courseWeeks(course) {
  const {firstWeek, lastWeek, weeks, repeat} = course;
  if (weeks) return weeks.slice();
  return Array.from({length: lastWeek - firstWeek + 1}, (_, i) => firstWeek + i)
    .filter(w => !repeat || w % 2 === (repeat === 'odd' ? 1 : 0));
}

function courseWeekLabel(course, compact = false) {
  if (course.weeks) {
    const ranges = [];
    for (const w of course.weeks) {
      const previous = ranges.at(-1);
      if (previous && previous.end + 1 === w) previous.end = w;
      else ranges.push({start:w,end:w});
    }
    return ranges.map(({start,end}) => start === end ? start : start+'–'+end).join('、') + '周';
  }
  return formatWeekRange(course.firstWeek, course.lastWeek, {compact})
    + (course.repeat ? (course.repeat === 'odd' ? ' · 单周' : ' · 双周') : '');
}

function getCoursesForWeek(courses, week) {
  return courses
    .filter(course => week === 0 || courseWeeks(course).includes(week))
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
    ...(course.repeat && {repeat: course.repeat}),
    ...(course.weeks && {weeks: course.weeks.slice().sort((a,b) => a-b)}),
    ...(course.notes?.trim() && {notes: course.notes.trim()}),
    ...(course.credits !== undefined && {credits: course.credits}),
    ...(course.color && {color: course.color}),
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

  const {weeks, repeat, credits, notes, color} = draft;
  if (repeat !== undefined && !['odd','even'].includes(repeat)) return '周次模式无效。';
  if (weeks !== undefined && (repeat || !Array.isArray(weeks) || !weeks.length ||
      new Set(weeks).size !== weeks.length || weeks.some(w => !Number.isInteger(w) || w < firstWeek || w > lastWeek))) {
    return '请填写开课周与结束周之间的周次，用逗号分隔，不能重复。';
  }
  if (credits !== undefined && (!Number.isFinite(credits) || credits < 0 || credits > 100)) return '学分须为 0 到 100。';
  if (notes !== undefined && typeof notes !== 'string') return '备注须为文字。';
  if (color !== undefined && (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color))) return '课程颜色无效。';
  const active = courseWeeks(draft);
  if (!active.length) return '所选范围内没有符合条件的教学周。';
  const conflict = courses.find(course => (
    (id == null || course.id !== id)
    && course.day === day
    && periodRangesOverlap(draft, course)
    && courseWeeks(course).some(w => active.includes(w))
  ));
  return conflict ? `上课时间与「${conflict.name}」冲突，请调整节次或周次。第${courseWeeks(conflict).filter(w=>active.includes(w)).join("、")}周 · ${schedule.weekdays[day]} · ${formatPeriodRange(Math.max(start,conflict.start),Math.min(end,conflict.end))}` : '';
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
