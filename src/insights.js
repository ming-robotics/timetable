function refreshInsights(state,byId,slots) {
  const {periods,evening,weekCount,weekdays}=scheduleData;
  const minutes = value => Number(value.slice(0,2))*60 + Number(value.slice(3));

  const {position,courses,todayDay,semesterMonday} = state;
  const overview = byId('overview');
  overview.hidden = !position.week;
  overview.replaceChildren();
  const grid = document.querySelector('.schedule-grid');
  grid.classList.remove('show-clock');

  const clock = new Date(Date.now()+8*3600000).toISOString().slice(11,16);
  const now = minutes(clock);
  const times = c => getCourseTimeRange(periods,c,evening).map(minutes);
  const counts = new Map(courses.map(c=>[c.id,{n:remaining(c,position,now),finalWeek:courseWeeks(c).at(-1)}]));
  for(const card of document.querySelectorAll('.course[data-course-id]')){
    let hint = card.querySelector('.remaining');
    if(!hint) {hint=document.createElement('small'); hint.className='remaining'; card.append(hint);}
    const {n,finalWeek}=counts.get(card.dataset.courseId);
    hint.textContent=position.state==='unset'?'':n===0?'已结课':
      finalWeek===position.week?'本周最后一次课':n===1?'最后一次课':'剩 '+n+' 次';
  }
  if (!position.week) return;
  const today = getCoursesForWeek(courses,position.week).filter(c => c.day === position.day);
  const live = today.find(c => times(c)[0]<=now && now<times(c)[1]);
  const upcoming = today.filter(c => times(c)[0]>now);
  let next = upcoming[0], day = '';
  for (let w=position.week; !next && w<=weekCount;w++) {
    next = getCoursesForWeek(courses,w).find(c => w>position.week || c.day>position.day);
    if (next) day = getSemesterWeekDates(semesterMonday,w)[next.day]?.slice(5) + ' ';
  }
  const summary = document.createElement('strong');
  summary.textContent = weekdays[position.day] + ' · 今日 ' + today.length + ' 节 · 待上 ' + upcoming.length + ' 节';
  overview.append(summary);
  const w = position.week + Number(position.day===6);
  const first = w<=weekCount && getCoursesForWeek(courses,w).find(c=>c.day===(position.day+1)%7);
  const tomorrow=document.createElement('span');
  tomorrow.textContent=first?'明天首课 · '+[getCourseTime(periods,first,evening),first.name,first.room].filter(Boolean).join(' '):'明天无课';

  for (const c of [live,next]) {
    if (!c) continue;
    const row = document.createElement('span');
    const label = c === live ? '正在上课 · 距下课 '+(times(c)[1]-now)+' 分钟' : day ? '下一节 ' + day : '还有 ' + (times(c)[0]-now) + ' 分钟';
    for (const value of [label,c.name,getCourseTime(periods,c,evening),c.room].filter(Boolean)) {
      const part = document.createElement('b');
      part.textContent = value;
      row.append(part);
    }
    overview.append(row);
  }
  if(w<=weekCount) overview.append(tomorrow);
  if (!live && !next) overview.append('本学期课程已结束');
  if (todayDay === null) return;
  for (const card of document.querySelectorAll('.course-today')) {
    const course = today.find(c => c.id === card.dataset.courseId);
    if (!course) continue;
    const [a,b]=times(course);
    card.style.setProperty('--elapsed',100*(now-a)/(b-a)+'%');
    card.classList.toggle('live',course === live);
    card.classList.toggle('past',times(course)[1]<=now);
  }
  [...byId('schedule-rows').children].forEach((row,i) => {
    const [a,b] = slots[i].time.map(minutes);
    const active = a<=now && now<b && (i<periods.length || (live ? live.end===slots[i].end : i===slots.length-1));
    if (active) {
      const y = row.getBoundingClientRect().top - grid.getBoundingClientRect().top + row.offsetHeight*(now-a)/(b-a);
      grid.style.setProperty('--clock-y',y+'px');
      grid.classList.add('show-clock');
    }
  });
}
