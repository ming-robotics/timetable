(() => {
  const { school, program, weekCount, selectedCredits, weekdays, afternoonStart, periods, evening, courses } = scheduleData;
  const byId = id => document.getElementById(id);
  const weekPicker = byId('week-picker');
  const previousWeek = byId('previous-week');
  const nextWeek = byId('next-week');
  const scheduleRows = byId('schedule-rows');
  const mobileSchedule = byId('mobile-schedule');
  const courseDetail = byId('course-detail');

  function createElement(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content) element.textContent = content;
    return element;
  }

  function showDetails(course) {
    byId('detail-title').textContent = course.name;
    byId('detail-class').textContent = course.arranged ? `${course.group} · 人工安排` : course.group;
    byId('detail-time').textContent = `${weekdays[course.day]} ${formatPeriodRange(course.start, course.end)} · ${getCourseTime(periods, course)}`;
    byId('detail-room').textContent = course.room;
    byId('detail-teacher').textContent = course.teacher;
    byId('detail-weeks').textContent = formatWeekRange(course.firstWeek, course.lastWeek);
    courseDetail.showModal();
  }

  function courseCard(course) {
    const card = createElement('button', `course ${course.theme}`);
    const weeks = formatWeekRange(course.firstWeek, course.lastWeek);
    const time = getCourseTime(periods, course);
    card.type = 'button';
    card.setAttribute('aria-label', `${course.name}，${course.group}，${weekdays[course.day]} ${time}，${course.room}，${course.teacher}，${weeks}。查看课程详情`);
    const metadata = createElement('span', 'course-meta');
    metadata.append(
      createElement('span', '', `${course.teacher} · ${course.group}`),
      createElement('span', 'course-weeks', formatWeekRange(course.firstWeek, course.lastWeek, { compact: true })),
    );
    card.append(
      createElement('span', 'course-title', course.name),
      createElement('span', 'course-room', course.room),
      metadata,
    );
    card.addEventListener('click', () => showDetails(course));
    return card;
  }

  function renderGrid(visibleCourses) {
    const rows = periods.map(([start, end], index) => {
      const number = index + 1;
      const row = createElement('tr', number === afternoonStart ? 'session-start' : '');
      const timeCell = createElement('th', 'period', formatPeriodRange(number));
      timeCell.scope = 'row';
      timeCell.append(createElement('span', '', formatTimeRange(start, end)));
      row.append(timeCell);

      weekdays.forEach((_, day) => {
        const course = visibleCourses.find(item => item.day === day && item.start <= number && item.end >= number);
        if (course && course.start < number) return;

        const cell = createElement('td', course ? 'course-cell' : '');
        if (course) {
          cell.rowSpan = course.end - course.start + 1;
          cell.style.setProperty('--course-span', cell.rowSpan);
          cell.append(courseCard(course));
        }
        row.append(cell);
      });
      return row;
    });
    scheduleRows.replaceChildren(...rows);
  }

  function renderMobile(visibleCourses) {
    const sections = weekdays.map((weekday, day) => {
      const section = document.createElement('section');
      section.append(createElement('h3', '', weekday));
      const dailyCourses = visibleCourses.filter(course => course.day === day);

      for (const course of dailyCourses) {
        const session = createElement('div', 'mobile-session');
        const time = createElement('div', 'session-time');
        time.append(
          createElement('strong', '', getCourseTime(periods, course)),
          createElement('span', '', formatPeriodRange(course.start, course.end)),
        );
        session.append(time, courseCard(course));
        section.append(session);
      }
      if (dailyCourses.length === 0) section.append(createElement('p', 'no-courses', '当天无课'));
      return section;
    });
    mobileSchedule.replaceChildren(...sections);
  }

  function selectWeek(week) {
    const visibleCourses = getCoursesForWeek(courses, week);
    const label = week === 0 ? '全部周次' : formatWeekRange(week);
    weekPicker.value = String(week);
    previousWeek.disabled = week === 0;
    nextWeek.disabled = week === weekCount;
    previousWeek.setAttribute('aria-label', week === 1 ? '返回全部周次' : '上一周');
    nextWeek.setAttribute('aria-label', week === 0 ? '查看第 1 周' : '下一周');
    byId('course-count').textContent = visibleCourses.length;
    byId('course-count-label').textContent = week === 0 ? '全部课程' : '本周课程';
    byId('week-status').textContent = `${label}，共 ${visibleCourses.length} 门课程`;
    byId('print-week').textContent = label;
    renderGrid(visibleCourses);
    renderMobile(visibleCourses);
  }

  function setupSchedule() {
    document.title = `我的课程表 · ${school}`;
    byId('school-name').textContent = school;
    byId('program-name').textContent = program;
    byId('semester-weeks').textContent = formatWeekRange(1, weekCount);
    byId('selected-credits').textContent = selectedCredits;

    const scheduleHeading = byId('schedule-heading');
    byId('weekday-columns').span = weekdays.length;
    for (const weekday of weekdays) {
      const heading = createElement('th', '', weekday);
      heading.scope = 'col';
      scheduleHeading.append(heading);
    }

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
    byId('print-schedule').addEventListener('click', () => window.print());
    selectWeek(0);
  }

  setupSchedule();
})();
