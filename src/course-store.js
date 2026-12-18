const COURSE_STORAGE_KEY = 'jxnu-timetable:courses';
const SEMESTER_STORAGE_KEY = 'jxnu-timetable:semester';

function createCourseStore(storage, schedule) {
  const version = 1;
  const invalidData = '本地课表数据格式有误，原有数据已保留。';
  const defaults = new Map(schedule.courses.map(course => [course.id, normalizeCourse(course)]));
  const restoreCheckpoints = new WeakMap();

  class InvalidCourseStateError extends Error {}

  function readStorage(key = COURSE_STORAGE_KEY) {
    try {
      return storage.getItem(key);
    } catch {
      const label = key === SEMESTER_STORAGE_KEY ? '学期设置' : '本地课表';
      throw new Error(`无法读取${label}，请检查浏览器的本地存储设置。`);
    }
  }

  function parseStoredRecord(raw) {
    if (raw === null) return { version, edits: [], deletedIds: [] };
    try {
      return JSON.parse(raw);
    } catch {
      throw new InvalidCourseStateError(invalidData);
    }
  }

  function parseState(raw) {
    const state = parseStoredRecord(raw);
    if (!state || typeof state.version !== 'number') throw new InvalidCourseStateError(invalidData);
    if (state.version !== version) throw new InvalidCourseStateError('本地课表数据版本暂不受支持，原有数据已保留。');
    const { edits, deletedIds, semesterMonday } = state;
    if (!Array.isArray(edits) || !Array.isArray(deletedIds) || !deletedIds.every(isCourseId)) {
      throw new InvalidCourseStateError(invalidData);
    }

    const occupiedIds = new Set(deletedIds);
    if (occupiedIds.size !== deletedIds.length) throw new InvalidCourseStateError(invalidData);
    for (const course of edits) {
      if (!hasValidCourseMetadata(course) || occupiedIds.has(course.id) || validateCourse(course, [], schedule)) {
        throw new InvalidCourseStateError(invalidData);
      }
      occupiedIds.add(course.id);
    }

    return { version, edits: edits.map(normalizeCourse), deletedIds, semesterMonday };
  }

  function readState() {
    return parseState(readStorage());
  }

  function embeddedSemester(raw) {
    try {
      return parseStoredRecord(raw)?.semesterMonday;
    } catch (error) {
      if (!(error instanceof InvalidCourseStateError)) throw error;
      return undefined;
    }
  }

  function resolveSemester(semesterMonday) {
    const value = semesterMonday === undefined ? readStorage(SEMESTER_STORAGE_KEY) ?? '' : semesterMonday;
    if (value !== '' && !isSemesterMonday(value)) {
      throw new Error('本地学期设置中的日期无效，请重新设置第 1 周的周一日期。');
    }
    return value;
  }

  function requireSemesterMonday(value) {
    if (value !== '' && !isSemesterMonday(value)) {
      throw new Error('请选择第 1 周的周一日期。');
    }
  }

  function mergeCourses({ edits, deletedIds }) {
    const courses = new Map(defaults);
    deletedIds.forEach(id => courses.delete(id));
    edits.forEach(course => courses.set(course.id, course));
    return Array.from(courses.values(), course => ({ ...course }));
  }

  function writeState(state, operation = '保存到本地') {
    try {
      storage.setItem(COURSE_STORAGE_KEY, JSON.stringify(state));
    } catch {
      throw new Error(`无法${operation}，请检查浏览器的本地存储设置或可用空间。`);
    }
    return mergeCourses(state);
  }

  function sameCourse(course, expected) {
    return JSON.stringify(course) === JSON.stringify(expected);
  }

  function requireCurrentCourse(courses, expected) {
    const current = courses.find(course => course.id === expected.id);
    if (!current || !sameCourse(current, normalizeCourse(expected))) {
      throw new Error('课程已被修改或删除，请关闭窗口后重新打开再试。');
    }
  }

  return {
    load() {
      return mergeCourses(readState());
    },

    loadSemester() {
      return resolveSemester(embeddedSemester(readStorage()));
    },

    saveSemester(semesterMonday) {
      requireSemesterMonday(semesterMonday);
      const state = readState();
      state.semesterMonday = semesterMonday;
      writeState(state, '保存学期设置');
      return semesterMonday;
    },

    loadBackupSnapshot() {
      const state = readState();
      return { courses: mergeCourses(state), semesterMonday: resolveSemester(state.semesterMonday) };
    },

    save(course, expectedCourse = null) {
      if (!hasValidCourseMetadata(course)) throw new Error('课程标识或属性无效。');
      const state = readState();
      const courses = mergeCourses(state);
      if (expectedCourse) {
        if (course.id !== expectedCourse.id) throw new Error('课程标识无法更改。');
        requireCurrentCourse(courses, expectedCourse);
      } else if (defaults.has(course.id) || courses.some(current => current.id === course.id) || state.deletedIds.includes(course.id)) {
        throw new Error('课程标识已存在，请重新打开新增窗口。');
      }

      const error = validateCourse(course, courses, schedule);
      if (error) throw new Error(error);

      const updated = normalizeCourse(course);
      state.edits = state.edits.filter(current => current.id !== course.id);
      if (!sameCourse(updated, defaults.get(course.id))) state.edits.push(updated);
      return writeState(state);
    },

    adjust(original, week, replacement, extra = false) {
      const courses = mergeCourses(readState());
      requireCurrentCourse(courses, original);
      const active = courseWeeks(original);
      if (!active.includes(week)) throw new Error('原课程在该周没有课。');
      if (!extra) {
        const remaining = active.filter(w => w !== week);
        const index = courses.findIndex(c => c.id === original.id);
        courses.splice(index, 1);
        if (remaining.length) courses.splice(index, 0, {...original, repeat: undefined, weeks: remaining});
        else if (replacement) replacement = {...replacement, id: original.id, credits: original.credits};
      }
      if (replacement) courses.push(replacement);
      return this.replace(courses);
    },

    remove(expectedCourse) {
      const state = readState();
      const { id } = expectedCourse;
      requireCurrentCourse(mergeCourses(state), expectedCourse);
      state.edits = state.edits.filter(course => course.id !== id);
      if (defaults.has(id)) state.deletedIds.push(id);
      return writeState(state);
    },

    prepareRestore() {
      const raw = readStorage();
      const legacySemester = readStorage(SEMESTER_STORAGE_KEY);
      let courseCount = null;
      try {
        courseCount = mergeCourses(parseState(raw)).length;
      } catch (error) {
        if (!(error instanceof InvalidCourseStateError)) throw error;
      }
      const checkpoint = Object.freeze({ courseCount });
      restoreCheckpoints.set(checkpoint, { raw, legacySemester });
      return checkpoint;
    },

    replace(replacement, checkpoint, semesterMonday) {
      validateCourseSnapshot(replacement, schedule);
      if (semesterMonday !== undefined) requireSemesterMonday(semesterMonday);
      const raw = readStorage();
      let existingSemester;
      if (checkpoint === undefined) {
        existingSemester = parseState(raw).semesterMonday;
      } else {
        const expected = restoreCheckpoints.get(checkpoint);
        if (!expected || expected.raw !== raw || expected.legacySemester !== readStorage(SEMESTER_STORAGE_KEY)) {
          throw new Error('本地课表已变更，请重新选择备份文件后再恢复。');
        }
        existingSemester = embeddedSemester(raw);
      }
      const courses = replacement.map(normalizeCourse);
      const restoredIds = new Set(courses.map(course => course.id));
      return writeState({
        version,
        edits: courses.filter(course => !sameCourse(course, defaults.get(course.id))),
        deletedIds: [...defaults.keys()].filter(id => !restoredIds.has(id)),
        semesterMonday: semesterMonday === undefined ? existingSemester : semesterMonday,
      });
    },
  };
}
