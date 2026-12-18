const calendarOffsetFormatter = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Shanghai',
  numberingSystem: 'latn',
  timeZoneName: 'longOffset',
});
const calendarEncoder = new TextEncoder();
const calendarLineBreak = '\r\n';

function getCalendarOffset(timestamp) {
  const zone = calendarOffsetFormatter.formatToParts(timestamp).find(({ type }) => type === 'timeZoneName').value;
  const offset = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(zone);
  if (!offset && zone === 'GMT') return 0;
  if (!offset) throw new Error('无法读取上课日期的北京时间偏移量。');
  const [, sign, hours, minutes, seconds = '0'] = offset;
  return (sign === '+' ? 1 : -1) * (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000;
}

function getCalendarInstant(date, time) {
  const clock = Date.parse(`${date}T${time}:00Z`);
  if (!Number.isFinite(clock)) throw new Error('上课时间超出日历支持的范围。');

  // Resolve the offset at the class instant in case a transition lies between the two clocks.
  const estimate = clock - getCalendarOffset(clock);
  const instant = clock - getCalendarOffset(estimate);
  if (instant + getCalendarOffset(instant) !== clock) {
    throw new Error('课表中有上课时间无法对应到北京时间。');
  }
  return instant;
}

function formatCalendarTimestamp(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('日期超出日历支持的范围。');
  const iso = date.toISOString();
  if (!/^\d{4}-/.test(iso) || iso.startsWith('0000-')) throw new Error('日期超出日历支持的范围。');
  return `${iso.slice(0, 19).replace(/[-:]/g, '')}Z`;
}

function escapeCalendarText(value) {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, '\\n')
    .replace(/[,;]/g, character => `\\${character}`);
}

function foldCalendarLine(line) {
  if (calendarEncoder.encode(line).length <= 75) return line;
  let folded = '';
  let width = 0;
  for (const character of line) {
    const bytes = calendarEncoder.encode(character).length;
    if (width + bytes > 75) {
      folded += `${calendarLineBreak} `;
      width = 1;
    }
    folded += character;
    width += bytes;
  }
  return folded;
}

function calendarCourseUid(id, date) {
  // Encode each unsafe character distinctly so edited names and notes do not change the UID.
  const courseId = id.replace(/[^A-Za-z0-9_-]/gu, character => `~${character.codePointAt(0).toString(16)}~`);
  return `${date}-${courseId}@jxnu-timetable.local`;
}

function createCalendarExport({ courses, semesterMonday, fromWeek = 1, toWeek, alarm = 0 }, schedule, generatedAt = new Date()) {
  if (!isSemesterMonday(semesterMonday)) throw new Error('请先在「学期设置」填写第 1 周的周一日期。');
  validateCourseSnapshot(courses, schedule);
  if (courses.length === 0) throw new Error('当前课表没有可导出的课程。');
  toWeek ??= schedule.weekCount;
  if (!Number.isInteger(fromWeek) || !Number.isInteger(toWeek) || fromWeek < 1 || fromWeek > toWeek || toWeek > schedule.weekCount ||
      !Number.isInteger(alarm) || alarm < 0 || alarm > 1440) throw new Error('请检查导出周次和提醒时间。');
  const stamp = formatCalendarTimestamp(generatedAt);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//JXNU Timetable//Course Calendar//ZH-CN',
    'CALSCALE:GREGORIAN',
  ];
  let eventCount = 0;

  for (let week = fromWeek; week <= toWeek; week++) {
    const weeklyCourses = getCoursesForWeek(courses, week);
    if (weeklyCourses.length === 0) continue;
    const dates = getSemesterWeekDates(semesterMonday, week);
    if (dates.length === 0) throw new Error('上课日期超出日历支持的范围。');

    for (const course of weeklyCourses) {
      const [start, end] = getCourseTimeRange(schedule.periods, course, schedule.evening);
      const date = dates[course.day];
      const startsAt = getCalendarInstant(date, start);
      const endsAt = getCalendarInstant(date, end);
      if (endsAt <= startsAt) throw new Error('下课时间须晚于上课时间。');

      lines.push(
        'BEGIN:VEVENT',
        `UID:${calendarCourseUid(course.id, date)}`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${formatCalendarTimestamp(startsAt)}`,
        `DTEND:${formatCalendarTimestamp(endsAt)}`,
        `SUMMARY:${escapeCalendarText(course.name)}`,
      );
      if (course.room) lines.push(`LOCATION:${escapeCalendarText(course.room)}`);
      const description = [`${formatWeekRange(week)} · ${formatPeriodRange(course.start, course.end)}`];
      if (course.group) description.push(`班级：${course.group}`);
      if (course.teacher) description.push(`教师：${course.teacher}`);
      if (course.arranged) description.push('人工安排');
      lines.push(`DESCRIPTION:${escapeCalendarText(description.join('\n'))}`);
      if (alarm) lines.push('BEGIN:VALARM','ACTION:DISPLAY','TRIGGER:-PT' + alarm + 'M',
        'DESCRIPTION:' + escapeCalendarText(course.name), 'END:VALARM');
      lines.push('END:VEVENT');
      eventCount++;
    }
  }

  if (!eventCount) throw new Error('所选周次没有课程。');
  lines.push('END:VCALENDAR', '');
  return { content: lines.map(foldCalendarLine).join(calendarLineBreak), eventCount };
}
