const COURSE_STORAGE_KEY = 'jxnu-timetable:courses';

function createCourseStore(storage, schedule) {
  const version = 1;
  const invalidData = '本地课表数据格式有误，原有数据已保留。';
  const defaults = new Map(schedule.courses.map(course => [course.id, normalizeCourse(course)]));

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

  function validId(id) {
    return typeof id === 'string' && id.length > 0 && id === id.trim();
  }

  function validMetadata(course) {
    return course && validId(course.id)
      && (course.theme === undefined || (typeof course.theme === 'string' && /^[a-z][a-z0-9-]*$/.test(course.theme)))
      && (course.arranged === undefined || typeof course.arranged === 'boolean');
  }

  function readState() {
    let raw;
    try {
      raw = storage.getItem(COURSE_STORAGE_KEY);
    } catch {
      throw new Error('无法读取本地课表，请检查浏览器的本地存储设置。');
    }
    if (raw === null) return { version, edits: [], deletedIds: [] };

    let state;
    try {
      state = JSON.parse(raw);
    } catch {
      throw new Error(invalidData);
    }

    if (!state || typeof state.version !== 'number') throw new Error(invalidData);
    if (state.version !== version) throw new Error('本地课表数据版本暂不受支持，原有数据已保留。');
    const { edits, deletedIds } = state;
    if (!Array.isArray(edits) || !Array.isArray(deletedIds) || !deletedIds.every(validId)) {
      throw new Error(invalidData);
    }

    const occupiedIds = new Set(deletedIds);
    if (occupiedIds.size !== deletedIds.length) throw new Error(invalidData);
    for (const course of edits) {
      if (!validMetadata(course) || occupiedIds.has(course.id) || validateCourse(course, [], schedule)) {
        throw new Error(invalidData);
      }
      occupiedIds.add(course.id);
    }

    return { version, edits: edits.map(normalizeCourse), deletedIds };
  }

  function mergeCourses({ edits, deletedIds }) {
    const courses = new Map(defaults);
    deletedIds.forEach(id => courses.delete(id));
    edits.forEach(course => courses.set(course.id, course));
    return Array.from(courses.values(), course => ({ ...course }));
  }

  function writeState(state) {
    try {
      storage.setItem(COURSE_STORAGE_KEY, JSON.stringify(state));
    } catch {
      throw new Error('无法保存到本地，请检查浏览器的本地存储设置或可用空间。');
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

    save(course, expectedCourse = null) {
      if (!validMetadata(course)) throw new Error('课程标识或属性无效。');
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

    remove(expectedCourse) {
      const state = readState();
      const { id } = expectedCourse;
      requireCurrentCourse(mergeCourses(state), expectedCourse);
      state.edits = state.edits.filter(course => course.id !== id);
      if (defaults.has(id)) state.deletedIds.push(id);
      return writeState(state);
    },
  };
}
