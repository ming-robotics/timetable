const COURSE_BACKUP_FORMAT = 'jxnu-timetable-backup';
const COURSE_BACKUP_VERSION = 2;

function validateCourseSnapshot(courses, schedule) {
  if (!Array.isArray(courses)) throw new Error('备份中的课程列表无效。');

  const ids = new Set();
  const previousCourses = [];
  for (const [index, course] of courses.entries()) {
    const row = `第 ${index + 1} 条课程`;
    if (!course || typeof course !== 'object' || Array.isArray(course) || !hasValidCourseMetadata(course)) {
      throw new Error(`${row}的标识或属性无效。`);
    }
    if (ids.has(course.id)) throw new Error(`${row}的课程标识重复。`);
    const error = validateCourse(course, previousCourses, schedule);
    if (error) throw new Error(`${row}有误。${error}`);
    ids.add(course.id);
    previousCourses.push(course);
  }
}

function createCourseBackup({ courses, semesterMonday }, schedule, exportedAt = new Date()) {
  validateCourseSnapshot(courses, schedule);
  if (semesterMonday !== '' && !isSemesterMonday(semesterMonday)) {
    throw new Error('备份中的第 1 周日期须为有效的周一。');
  }
  return JSON.stringify({
    format: COURSE_BACKUP_FORMAT,
    version: COURSE_BACKUP_VERSION,
    exportedAt: exportedAt.toISOString(),
    courses: courses.map(normalizeCourse),
    semesterMonday: semesterMonday || null,
  }, null, 2);
}

function parseCourseBackup(json, schedule) {
  let backup;
  try {
    backup = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('所选文件不是有效的 JSON。');
  }
  if (!backup || backup.format !== COURSE_BACKUP_FORMAT) throw new Error('所选文件不是本课表的 JSON 备份。');
  if (backup.version !== 1 && backup.version !== COURSE_BACKUP_VERSION) {
    throw new Error('暂不支持该课表备份版本。');
  }
  if (typeof backup.exportedAt !== 'string') throw new Error('备份缺少有效的导出时间。');
  const exportedAt = new Date(backup.exportedAt);
  if (!Number.isFinite(exportedAt.getTime()) || exportedAt.toISOString() !== backup.exportedAt) {
    throw new Error('备份缺少有效的导出时间。');
  }
  validateCourseSnapshot(backup.courses, schedule);
  let semesterMonday;
  if (backup.version === COURSE_BACKUP_VERSION) {
    if (backup.semesterMonday !== null && !isSemesterMonday(backup.semesterMonday)) {
      throw new Error('备份中的第 1 周日期须为有效的周一。');
    }
    semesterMonday = backup.semesterMonday ?? '';
  }
  return { courses: backup.courses.map(normalizeCourse), semesterMonday };
}
