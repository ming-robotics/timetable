function makeCards({createElement,showDetails,byId,weekdays,periods,evening}) {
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
    let timer, origin, held=false;
    card.addEventListener('click', e => {
      if(!held || !e.detail) showDetails(course);
      held=false;
    });
    const cancel = () => clearTimeout(timer);
    card.onpointerdown = e => {
      cancel();
      held=false;
      origin=e;
      if (e.pointerType === 'mouse' || !e.isPrimary) return;
      timer = setTimeout(() => {
        if(!card.isConnected || document.querySelector('dialog[open]')) return;
        held=true;
        showDetails(course);
        byId('edit-course').click();
      },550);
    };
    card.onpointermove = e => {if(origin && Math.hypot(e.clientX-origin.clientX,e.clientY-origin.clientY)>10)cancel();};
    card.onpointercancel = card.onpointerup = card.onpointerleave = cancel;
    card.oncontextmenu = e => e.preventDefault();
    return card;
  }

  return courseCard;
}
