const SEMESTER_STORAGE_KEY = 'jxnu-timetable:semester';

function createSemesterStore(storage) {
  return {
    load() {
      let firstMonday;
      try {
        firstMonday = storage.getItem(SEMESTER_STORAGE_KEY);
      } catch {
        throw new Error('无法读取学期设置，请检查浏览器的本地存储设置。');
      }
      if (firstMonday === null) return '';
      if (!isSemesterMonday(firstMonday)) {
        throw new Error('本地学期设置中的日期无效，请重新设置第 1 周的周一日期。');
      }
      return firstMonday;
    },

    save(firstMonday) {
      if (firstMonday !== '' && !isSemesterMonday(firstMonday)) {
        throw new Error('请选择第 1 周的周一日期。');
      }
      try {
        if (firstMonday === '') storage.removeItem(SEMESTER_STORAGE_KEY);
        else storage.setItem(SEMESTER_STORAGE_KEY, firstMonday);
      } catch {
        throw new Error('无法保存学期设置，请检查浏览器的本地存储设置或可用空间。');
      }
      return firstMonday;
    },
  };
}
