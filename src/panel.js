function setupPanel({byId, workspace, slots, selectWeek, exportCalendar, withTimetableWrite, reload, showStatus}) {
  const {store} = workspace;
  const {weekdays, periods, evening, weekCount, selectedCredits} = scheduleData;
  const dialog = byId('tools'), content = byId('tool-content'), more = byId('more');
  const dayPicker = byId('chosen-day');
  let state, daily = false, installPrompt;
  function open(title, html = '') {
    byId('tool-title').textContent = title;
    byId('tool-error').textContent = '';
    content.innerHTML = html;
    dialog.showModal();
  }
  function error(e) {
    byId('tool-error').textContent = e.message;
  }
  function button(label, action) {
    const item = document.createElement('button');
    item.className = 'secondary-button';
    item.textContent = label;
    item.onclick = action;
    content.append(item);
  }
  function history(undo) {
    try {
      const records = workspace.history();
      if (!records.length) return showStatus('暂无可恢复的历史记录。');
      const checkpoint = store.prepareRestore();
      const restore = async record => {
        try {
          const {courses,semesterMonday} = record.snapshot;
          await withTimetableWrite(() => undo ? store.undo(checkpoint) : store.replace(courses,checkpoint,semesterMonday));
          dialog.close();
          reload('已恢复至 ' + new Date(record.time).toLocaleString());
        } catch (e) { dialog.open ? error(e) : showStatus(e.message,true); }
      };
      if (undo) return restore(records[0]);
      open('历史快照','<p>最近 12 次保存前的课表，选择时间查看差异。</p>');
      for (const record of records) button(new Date(record.time).toLocaleString() + ' · ' + record.snapshot.courses.length + ' 门', () => {
        content.replaceChildren();
        const p = document.createElement('p');
        p.textContent = '开学日 ' + (record.snapshot.semesterMonday || '未设置') + ' · ' + snapshotDifference(state.courses,record.snapshot.courses);
        content.append(p);
        button('确认恢复',() => restore(record));
      });
    } catch (e) { showStatus(e.message,true); }
  }
  function terms() {
    open('我的学期','<p>各学期独立保存，JSON 备份仅包含当前学期。</p>');
    try {
      for (const term of workspace.terms().list) {
        button(term.name + (term.id === workspace.id ? ' · 当前' : ''), () => {
          try { workspace.switchTerm(term.id); } catch (e) { error(e); }
        });
      }
      content.insertAdjacentHTML('beforeend','<label class="editor-field">新学期名称<input id="term-input" maxlength="30" placeholder="例如 2027 春季"></label><label><input type="checkbox" id="copy-term"> 复制当前课程</label>');
      button('新建并切换', () => {
        try { workspace.switchTerm(null,byId('term-input').value,byId('copy-term').checked); } catch(e) { error(e); }
      });
    } catch(e) { error(e); }
  }
  function showFree() {
    open(state.week ? formatWeekRange(state.week) + ' · 空闲节次' : '整学期均空闲的节次','<p>切换教学周可查看该周的空闲节次。晚间两个选项的时间重叠。</p>');
    state.coursesByDay.forEach((courses,day) => {
      const list = slots.filter(slot => isCourseSlotAvailable(slot,courses));
      const row = document.createElement('p');
      row.textContent = weekdays[day] + '　' + (list.map(s => s.start === s.end ? s.start : s.start+'–'+s.end).join('、') || '无');
      content.append(row);
    });
  }
  function calendar() {
    if (!state.semesterMonday) return exportCalendar();
    open('导出日历', '<div class="editor-fields"><label class="editor-field">起始周<select id="from"></select></label><label class="editor-field">结束周<select id="to"></select></label></div><label class="editor-field">课前提醒<select id="alarm"><option value="0">不提醒</option><option value="5">提前 5 分钟</option><option value="15">提前 15 分钟</option><option value="30">提前 30 分钟</option></select></label><button id="download-calendar" class="primary-button">下载 ICS</button>');
    for (let w=1;w<=weekCount;w++) {
      for (const id of ['from','to']) byId(id).add(new Option(formatWeekRange(w),w));
    }
    byId('to').value = weekCount;
    byId('download-calendar').onclick = () => {
      const fromWeek = Number(byId('from').value), toWeek = Number(byId('to').value);
      if (fromWeek > toWeek) return error(new Error('结束周不能早于起始周。'));
      dialog.close();
      exportCalendar({fromWeek,toWeek,alarm:Number(byId('alarm').value)});
    };
  }
  function view(mode) {
    daily = mode;
    byId('daily').setAttribute('aria-pressed',mode);
    byId('weekly').setAttribute('aria-pressed',!mode);
    dayPicker.hidden = !mode;
    [...byId('mobile-schedule').children].forEach((section,i) => {
      section.hidden = mode && i !== Number(dayPicker.value);
      section.style.order = i === state.todayDay ? -1 : 0;
    });
  }
  function setup() {
    weekdays.forEach((name,i) => dayPicker.add(new Option(name,i)));
    byId('weekly').onclick = () => view(false);
    byId('daily').onclick = dayPicker.onchange = () => view(true);
    byId('history').onclick = () => history(false);
    byId('undo').onclick = () => history(true);
    byId('terms').onclick = terms;
    byId('free').onclick = showFree;
    byId('export-calendar').onclick = calendar;
    byId('setup-date').onclick = () => byId('semester-settings').click();
    byId('remind').onclick = () => byId('backup-courses').click();
    document.addEventListener('click',e => {
      if (!more.contains(e.target) || e.target.closest('button')) more.open = false;
    });
    document.addEventListener('keydown',e => { if (e.key === 'Escape') more.open = false; });
    const appearance = byId('appearance');
    const system = matchMedia('(prefers-color-scheme: dark)');
    const theme = () => {
      document.documentElement.classList.toggle('dark',appearance.value === 'dark' || (appearance.value === 'auto' && system.matches));
    };
    try { appearance.value = localStorage.getItem('jxnu:appearance') || 'auto'; } catch {}
    appearance.onchange = () => {
      theme();
      try { localStorage.setItem('jxnu:appearance',appearance.value); } catch {}
    };
    window.addEventListener('resize', () => { if (state) tick(); });
    system.addEventListener('change',theme);
    theme();
    let start;
    const mobile = byId('mobile-schedule');
    mobile.ontouchstart = e => { start = e.touches.length === 1 ? e.touches[0] : null; };
    mobile.ontouchend = e => {
      if (!start) return;
      const end = e.changedTouches[0], dx = end.clientX - start.clientX;
      if (Math.abs(dx)>65 && Math.abs(dx)>2*Math.abs(end.clientY-start.clientY)) {
        selectWeek(Math.max(0,Math.min(weekCount,state.week + (dx<0 ? 1 : -1))));
      }
      start = null;
    };
    window.addEventListener('beforeinstallprompt',e => {e.preventDefault(); installPrompt = e;});
    byId('install').onclick = () => {
      if (installPrompt) { installPrompt.prompt(); installPrompt = null; return; }
      open('添加到桌面',location.protocol === 'file:' ? '本地文件可创建桌面快捷方式。手机安装需要用 HTTPS 打开本站，再从浏览器菜单选择“添加到主屏幕”。本地课表请先下载备份再迁移。' : '在浏览器分享或菜单中选择“添加到主屏幕”或“安装应用”。');
    };
    if (location.protocol !== 'file:' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => showStatus('无法启用离线缓存。',true));
    }
  }
  const minutes = value => Number(value.slice(0,2))*60 + Number(value.slice(3));
  function tick() {
    const {position,courses,todayDay,semesterMonday} = state;
    const overview = byId('overview');
    overview.hidden = !position.week;
    overview.replaceChildren();
    const grid = document.querySelector('.schedule-grid');
    grid.classList.remove('show-clock');
    if (!position.week) return;
    const clock = new Date(Date.now()+8*3600000).toISOString().slice(11,16);
    const now = minutes(clock);
    const times = c => getCourseTimeRange(periods,c,evening).map(minutes);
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
    for (const c of [live,next]) {
      if (!c) continue;
      const row = document.createElement('span');
      const label = c === live ? '正在上课' : day ? '下一节 ' + day : '还有 ' + (times(c)[0]-now) + ' 分钟';
      for (const value of [label,c.name,getCourseTime(periods,c,evening),c.room].filter(Boolean)) {
        const part = document.createElement('b');
        part.textContent = value;
        row.append(part);
      }
      overview.append(row);
    }
    if (!live && !next) overview.append('本学期课程已结束');
    if (todayDay === null) return;
    for (const card of document.querySelectorAll('.course-today')) {
      const course = today.find(c => c.id === card.dataset.courseId);
      if (!course) continue;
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
  function update(next) {
    if (next.todayDay !== null && next.todayDay !== state?.todayDay) dayPicker.value = next.todayDay;
    state = next;
    view(daily);
    byId('setup-date').hidden = Boolean(state.semesterMonday);
    const recorded = state.courses.filter(c => c.credits !== undefined);
    const sum = recorded.reduce((n,c) => n+c.credits,0);
    const original = !workspace.id && !recorded.length;
    byId('credits-label').textContent = original ? '原课表学分' : recorded.length === state.courses.length ? '学期总学分' : '已填学分';
    byId('selected-credits').textContent = original ? selectedCredits : Number(sum.toFixed(2));
    byId('selected-credits').title = '原课表共 ' + selectedCredits + ' 学分 · 当前已填 ' + recorded.length + '/' + state.courses.length;
    try {
      byId('term-name').textContent = workspace.id ? ' · ' + workspace.terms().list.find(t=>t.id===workspace.id).name : '';
      byId('undo').hidden = !workspace.history().length;
      byId('remind').hidden = !workspace.needsBackup();
    } catch {}
    for (const card of document.querySelectorAll('.course[data-day]')) {
      if (state.week && state.position.week && (state.week < state.position.week ||
        (state.todayDay !== null && Number(card.dataset.day) < state.todayDay))) card.classList.add('past');
    }
    if (state.todayDay !== null) {
      for (const cell of byId('schedule-rows').querySelectorAll('td')) {
        if (cell.firstElementChild?.dataset.day === String(state.todayDay)) cell.classList.add('today-column');
      }
    }
    tick();
  }
  return {setup,update,tick};
}
