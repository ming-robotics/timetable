(() => {
  const { school, program, weekCount, selectedCredits, weekdays, afternoonStart, periods, evening } = scheduleData;
  const daytimeSlots = periods.map((time, index) => ({ start: index + 1, end: index + 1, time }));
  const slots = [...daytimeSlots, ...evening];
  const byId = id => document.getElementById(id);
  const weekPicker = byId('week-picker');
  const previousWeek = byId('previous-week');
  const nextWeek = byId('next-week');
  const returnToCurrentWeek = byId('return-current-week');
  const semesterStatus = byId('semester-status');
  const scheduleHeading = byId('schedule-heading');
  const scheduleRows = byId('schedule-rows');
  const mobileSchedule = byId('mobile-schedule');
  const courseDetail = byId('course-detail');
  const courseStatus = byId('course-status');
  const browserStorage = {
    getItem: key => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  };
  const workspace = createWorkspace(browserStorage, scheduleData);
  const {store} = workspace;
  let courses = scheduleData.courses;
  let semesterMonday = '';
  let semesterError = '';
  let campusDate = getCampusDate();
  let manualWeek = null;

  setupSemesterDialog({
    store,
    withTimetableWrite,
    onChange: saved => {
      semesterMonday = saved;
      semesterError = '';
      manualWeek = null;
      showStatus('');
      renderSchedule();
    },
  });
  const { setDetailCourse, openNewCourse } = setupCourseEditor({
    schedule: scheduleData,
    store,
    getWeek: () => Number(weekPicker.value),
    withTimetableWrite,
    onChange: applyCourseChange,
  });
  setupBackupDialog({
    store,
    schedule: scheduleData,
    withTimetableWrite,
    onRestore: restored => {
      loadLocalSemester();
      manualWeek = null;
      applyCourseChange(restored, `已恢复课表，共 ${restored.length} 门课程。`, undefined, byId('backup-courses'));
    },
  });

  function withTimetableWrite(action) {
    // Keep timetable writes ordered across tabs where the browser supports origin-scoped locks.
    return navigator.locks ? navigator.locks.request(COURSE_STORAGE_KEY, action) : action();
  }

  function createElement(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content) element.textContent = content;
    return element;
  }

  function showDetails(course) {
    setDetailCourse(course);
    byId('detail-title').textContent = course.name;
    byId('detail-class').textContent = [course.group, course.arranged ? '人工安排' : ''].filter(Boolean).join(' · ');
    byId('detail-time').textContent = `${weekdays[course.day]} ${formatPeriodRange(course.start, course.end)} · ${getCourseTime(periods, course, evening)}`;
    byId('detail-room').textContent = course.room || '未填写';
    byId('detail-teacher').textContent = course.teacher || '未填写';
    byId('detail-weeks').textContent = courseWeekLabel(course);
    byId('detail-notes').textContent = course.notes || '无';
    byId('detail-credits').textContent = course.credits ?? '未填写';
    courseDetail.showModal();
  }

  function courseCard(course, { showTime = false, isToday = false } = {}) {
    const card = createElement('button', 'course');
    const weeks = courseWeekLabel(course);
    card.style.setProperty('--tone-mark',courseColor(course));
    card.dataset.day = course.day;
    const time = getCourseTime(periods, course, evening);
    card.type = 'button';
    card.dataset.courseId = course.id;
    const description = [course.name, course.group, `${weekdays[course.day]} ${time}`, course.room, course.teacher, weeks];
    if (isToday) {
      card.classList.add('course-today');
      description.unshift('今天的课程');
    }
    card.setAttribute('aria-label', `${description.filter(Boolean).join('，')}。查看课程详情`);
    const metadata = createElement('span', 'course-meta');
    metadata.append(
      createElement('span', '', [course.teacher, course.group].filter(Boolean).join(' · ')),
      createElement('span', 'course-weeks', courseWeekLabel(course,true)),
    );
    const title = createElement('span', 'course-title', course.name);
    if (isToday) {
      const heading = createElement('span', 'course-today-heading');
      heading.append(title, createElement('span', 'today-badge', '今天'));
      card.append(heading);
    } else {
      card.append(title);
    }
    if (showTime) {
      card.append(createElement('span', 'course-slot', `${formatPeriodRange(course.start, course.end)} · ${time}`));
    }
    if (course.room) card.append(createElement('span', 'course-room', course.room));
    card.append(metadata);
    card.addEventListener('click', () => showDetails(course));
    return card;
  }

  function courseCell(courses, todayDay, { rowSpan = 1, showTime = false } = {}) {
    const cell = createElement('td', 'course-cell');
    cell.rowSpan = rowSpan;
    cell.style.setProperty('--course-span', showTime ? 1 : rowSpan);
    for (const course of courses) {
      cell.append(courseCard(course, { showTime, isToday: course.day === todayDay }));
    }
    return cell;
  }

  function emptySlotButton(day, { start, end, time }, withLabel = false) {
    const button = createElement('button', 'empty-slot');
    const period = formatPeriodRange(start, end);
    const hours = formatTimeRange(...time);
    const description = `${weekdays[day]} ${period} ${hours}，新增课程`;
    button.type = 'button';
    button.dataset.day = day;
    button.dataset.start = start;
    button.dataset.end = end;
    button.setAttribute('aria-label', description);
    const icon = createElement('span', 'plus-icon');
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    if (withLabel) {
      const label = createElement('span', 'empty-slot-label');
      label.append(createElement('span', '', period), createElement('span', 'empty-slot-hours', hours));
      button.append(label);
    } else {
      button.title = description;
    }
    button.addEventListener('click', () => openNewCourse({ day, start, end }));
    return button;
  }

  function vacantCell(day, slot) {
    const cell = createElement('td', 'vacant-cell');
    cell.append(emptySlotButton(day, slot));
    return cell;
  }

  function overlappingCell() {
    const cell = createElement('td', 'overlapping-slot');
    cell.append(createElement('span', 'overlapping-slot-note', '时段重叠'));
    return cell;
  }

  function shortDate(date) {
    const [, month, day] = date.split('-').map(Number);
    return `${month}月${day}日`;
  }

  function weekdayHeading(tag, day, dates, todayDay) {
    const heading = createElement(tag, day >= 5 ? 'weekday-weekend' : '', weekdays[day]);
    if (dates[day]) {
      const date = createElement('time', 'schedule-date', shortDate(dates[day]));
      date.dateTime = dates[day];
      heading.append(' ', date);
    }
    if (day === todayDay) {
      heading.classList.add('weekday-today');
      heading.setAttribute('aria-current', 'date');
    }
    return heading;
  }

  function periodHeading(start, end, time) {
    const heading = createElement('th', 'period', formatPeriodRange(start, end));
    heading.scope = 'row';
    heading.append(createElement('span', '', formatTimeRange(...time)));
    return heading;
  }

  function renderGrid(coursesByDay, dates, todayDay) {
    const headings = weekdays.map((_, day) => {
      const heading = weekdayHeading('th', day, dates, todayDay);
      heading.scope = 'col';
      return heading;
    });
    scheduleHeading.replaceChildren(scheduleHeading.firstElementChild, ...headings);

    const daytimeGroups = coursesByDay.map(dailyCourses =>
      groupCoursesByPeriod(dailyCourses.filter(course => isDaytimeRange(periods, course))));

    const rows = daytimeSlots.map(slot => {
      const row = createElement('tr', slot.start === afternoonStart ? 'session-start' : '');
      row.append(periodHeading(slot.start, slot.end, slot.time));

      for (const [day, groups] of daytimeGroups.entries()) {
        const group = groups.find(item => item.start <= slot.start && item.end >= slot.start);
        if (!group) {
          row.append(vacantCell(day, slot));
        } else if (group.start === slot.start) {
          row.append(courseCell(group.courses, todayDay, {
            rowSpan: group.end - group.start + 1,
            showTime: group.courses.length > 1,
          }));
        }
      }
      return row;
    });

    const eveningRows = evening.map((slot, index) => {
      const row = createElement('tr', index === 0 ? 'evening-session session-start' : 'evening-session');
      row.append(periodHeading(slot.start, slot.end, slot.time));
      for (const [day, dailyCourses] of coursesByDay.entries()) {
        const sessionCourses = dailyCourses.filter(course => course.start === slot.start && course.end === slot.end);
        if (sessionCourses.length) {
          row.append(courseCell(sessionCourses, todayDay));
        } else {
          row.append(isCourseSlotAvailable(slot, dailyCourses) ? vacantCell(day, slot) : overlappingCell());
        }
      }
      return row;
    });
    scheduleRows.replaceChildren(...rows, ...eveningRows);
  }

  function renderMobile(coursesByDay, dates, todayDay) {
    const sections = coursesByDay.map((dailyCourses, day) => {
      const section = document.createElement('section');
      section.append(weekdayHeading('h3', day, dates, todayDay));

      for (const course of dailyCourses) {
        const session = createElement('div', 'mobile-session');
        const time = createElement('div', 'session-time');
        time.append(
          createElement('strong', '', getCourseTime(periods, course, evening)),
          createElement('span', '', formatPeriodRange(course.start, course.end)),
        );
        session.append(time, courseCard(course, { isToday: day === todayDay }));
        section.append(session);
      }
      if (dailyCourses.length === 0) section.append(createElement('p', 'no-courses', '当天无课'));

      const availableSlots = slots.filter(slot => isCourseSlotAvailable(slot, dailyCourses));
      if (availableSlots.length) {
        const vacancies = createElement('details', 'mobile-vacancies');
        const summary = createElement('summary', '', '空闲节次');
        summary.setAttribute('aria-label', `${weekdays[day]}空闲节次`);
        const grid = createElement('div', 'mobile-vacancy-grid');
        grid.append(...availableSlots.map(slot => emptySlotButton(day, slot, true)));
        vacancies.append(summary, grid);
        section.append(vacancies);
      }
      return section;
    });
    mobileSchedule.replaceChildren(...sections);
  }

  function renderSemesterStatus(position, week) {
    let message = semesterError || '设置第 1 周的周一，打开时自动定位教学周。';
    if (position.state === 'active') {
      const hasCoursesToday = courses.some(course =>
        course.day === position.day && courseWeeks(course).includes(position.week));
      message = `今天 ${shortDate(campusDate)} · ${formatWeekRange(position.week)}`;
      if (!hasCoursesToday) message += ' · 今日无课';
    } else if (position.state === 'before') {
      message = `学期尚未开始 · 第 1 周从 ${semesterMonday} 起`;
    } else if (position.state === 'after') {
      message = '本学期已结束';
    }
    if (semesterStatus.textContent !== message) semesterStatus.textContent = message;
    semesterStatus.classList.toggle('semester-status-error', Boolean(semesterError));
    returnToCurrentWeek.hidden = position.week === null || position.week === week;
  }

  function renderSchedule() {
    const position = getSemesterPosition(semesterMonday, campusDate, weekCount);
    const week = manualWeek ?? position.week ?? 0;
    const todayDay = week === position.week ? position.day : null;
    const dates = week && semesterMonday ? getSemesterWeekDates(semesterMonday, week) : [];
    const visibleCourses = getCoursesForWeek(courses, week);
    const coursesByDay = weekdays.map((_, day) => visibleCourses.filter(course => course.day === day));
    const label = week === 0 ? '全部周次' : formatWeekRange(week);
    weekPicker.value = String(week);
    previousWeek.disabled = week === 0;
    nextWeek.disabled = week === weekCount;
    previousWeek.setAttribute('aria-label', week === 1 ? '返回全部周次' : '上一周');
    nextWeek.setAttribute('aria-label', week === 0 ? '查看第 1 周' : '下一周');
    byId('course-count').textContent = visibleCourses.length;
    byId('course-count-label').textContent = week === 0 ? '全部课程' : week === position.week ? '本周课程' : '该周课程';
    byId('week-status').textContent = `${label}，共 ${visibleCourses.length} 门课程`;
    byId('print-week').textContent = label;
    renderSemesterStatus(position, week);
    renderGrid(coursesByDay, dates, todayDay);
    renderMobile(coursesByDay, dates, todayDay);
    panel.update({courses, coursesByDay, week, position, todayDay, semesterMonday});
  }

  function selectWeek(week) {
    manualWeek = week;
    renderSchedule();
  }

  function refreshCampusDate() {
    const date = getCampusDate();
    if (date === campusDate) return panel.tick();
    campusDate = date;
    renderSchedule();
  }

  function showStatus(message, isError = false) {
    courseStatus.textContent = message;
    courseStatus.hidden = !message;
    courseStatus.classList.toggle('course-status-error', isError);
  }

  function exportCalendar(options = {}) {
    try {
      const snapshot = store.loadBackupSnapshot();
      const { content, eventCount } = createCalendarExport({...snapshot,...options}, scheduleData);
      downloadFile(content, {
        filename: `课表-${snapshot.semesterMonday}.ics`,
        type: 'text/calendar;charset=utf-8',
      });
      showStatus(`已发起日历下载，包含 ${eventCount} 次上课安排。`);
    } catch (error) {
      showStatus(error.message, true);
    }
  }

  function applyCourseChange(savedCourses, message, focusId, fallback = byId('new-course')) {
    courses = savedCourses;
    renderSchedule();
    const cards = document.querySelectorAll('[data-course-id]');
    const visibleCard = Array.from(cards).find(card => card.dataset.courseId === focusId && card.getClientRects().length);
    (visibleCard ?? fallback).focus();
    showStatus(message);
  }

  function loadLocalCourses() {
    try {
      courses = store.load();
      showStatus('');
    } catch (error) {
      showStatus(error.message, true);
    }
  }

  function loadLocalSemester() {
    try {
      semesterMonday = store.loadSemester();
      semesterError = '';
    } catch (error) {
      semesterMonday = '';
      semesterError = error.message;
    }
  }

  function setupSchedule() {
    document.title = `我的课程表 · ${school}`;
    byId('school-name').textContent = school;
    byId('program-name').textContent = program;
    byId('semester-weeks').textContent = formatWeekRange(1, weekCount);
    byId('selected-credits').textContent = selectedCredits;

    byId('weekday-columns').span = weekdays.length;

    const periodReference = byId('period-reference');
    periods.forEach(([start, end], index) => {
      periodReference.append(
        createElement('dt', '', formatPeriodRange(index + 1)),
        createElement('dd', '', formatTimeRange(start, end)),
      );
    });

    const eveningPeriods = byId('evening-periods');
    for (const { start, end, time: [startTime, endTime] } of evening) {
      const label = createElement('span', '', formatPeriodRange(start, end));
      const range = createElement('span', 'evening-range');
      range.append(createElement('time', '', startTime), '–', createElement('time', '', endTime));
      label.append(' ', range);
      eveningPeriods.append(label);
    }

    for (let week = 1; week <= weekCount; week++) {
      weekPicker.add(new Option(formatWeekRange(week), week));
    }
    weekPicker.addEventListener('change', () => selectWeek(Number(weekPicker.value)));
    previousWeek.addEventListener('click', () => selectWeek(Number(weekPicker.value) - 1));
    nextWeek.addEventListener('click', () => selectWeek(Number(weekPicker.value) + 1));
    returnToCurrentWeek.addEventListener('click', () => {
      manualWeek = null;
      renderSchedule();
      weekPicker.focus();
    });
    byId('print-schedule').addEventListener('click', () => window.print());
    panel.setup();
    window.addEventListener('storage', event => {
      const coursesChanged = event.key === workspace.stateKey || event.key === null;
      const semesterChanged = coursesChanged || event.key === workspace.dateKey;
      if (coursesChanged) loadLocalCourses();
      if (semesterChanged) loadLocalSemester();
      if (coursesChanged || semesterChanged) renderSchedule();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refreshCampusDate();
    });
    window.setInterval(refreshCampusDate, 60000);
    loadLocalCourses();
    loadLocalSemester();
    renderSchedule();
  }

  const panel = setupPanel({byId, workspace, slots, selectWeek, exportCalendar, withTimetableWrite,
    reload(message) {
      loadLocalSemester();
      manualWeek = null;
      applyCourseChange(store.load(),message);
    }, showStatus});
  setupSchedule();
})();
