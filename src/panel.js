function setupPanel({byId, workspace, slots, selectWeek, exportCalendar, withTimetableWrite, reload, showStatus}) {
  const {store} = workspace;
  const {weekdays, periods, evening, weekCount, selectedCredits} = scheduleData;
  const dialog = byId('tools'), content = byId('tool-content'), more = byId('more');
  const dayPicker = byId('chosen-day');
  let state, daily = false, installPrompt;
  function open(title, html = '') {
    byId('tool-title').textContent = title;
    byId('tool-error').hidden = false;
    byId('tool-error').textContent = '';
    content.innerHTML = html;
    dialog.showModal();
  }
  function error(e) {
    byId('tool-error').hidden = false;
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
  async function changeTerm(...args) {
    try { await withTimetableWrite(()=>workspace.switchTerm(...args)); }
    catch(e) { error(e); }
  }
  function terms() {
    open('我的学期','<p>各学期独立保存，单学期 JSON 仅包含当前学期，可从更多中备份所有学期。</p>');
    try {
      for (const term of workspace.terms().list) {
        button(term.name + (term.id === workspace.id ? ' · 当前' : ''), () => {
          changeTerm(term.id);
        });
      }
      content.insertAdjacentHTML('beforeend','<label class="editor-field">新学期名称<input id="term-input" maxlength="30" placeholder="例如 2027 春季"></label><label><input type="checkbox" id="copy-term"> 复制当前课程</label>');
      button('新建并切换', () => {
        changeTerm(null,byId('term-input').value,byId('copy-term').checked);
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
    setupPlanning({byId,workspace,open,content,button,error,dialog,get:()=>state,withTimetableWrite,reload,selectWeek});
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
    more.ontoggle=()=>{
      if(!more.open)more.classList.remove('from-dock');
      document.querySelector('#dock [data-go="more"]').setAttribute('aria-expanded',more.open);
    };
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
    mobile.addEventListener('touchcancel',()=>{start=null;});
    mobile.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null;},{passive:true});
    mobile.addEventListener('touchend',e=>{
      if (!start || document.querySelector('dialog[open]')) {start=null;return;}
      const end = e.changedTouches[0], dx = end.clientX - start.clientX;
      if (Math.abs(dx)>65 && Math.abs(dx)>2*Math.abs(end.clientY-start.clientY)) {
        const next=Math.max(0,Math.min(weekCount,state.week + (dx<0 ? 1 : -1)));
        if(next!==state.week){
          selectWeek(next);
          if(mobile.getBoundingClientRect().top<0)
            document.querySelector('.schedule-toolbar').scrollIntoView({block:'start'});
        }
      }
      start = null;
    },{passive:true});
    window.addEventListener('beforeinstallprompt',e => {e.preventDefault(); installPrompt = e;});
    byId('install').onclick = () => {
      if (installPrompt) { installPrompt.prompt(); installPrompt = null; return; }
      open('添加到桌面',location.protocol === 'file:' ? '本地文件可创建桌面快捷方式。手机安装需要用 HTTPS 打开本站，再从浏览器菜单选择“添加到主屏幕”。本地课表请先下载备份再迁移。' : '在浏览器分享或菜单中选择“添加到主屏幕”或“安装应用”。');
    };
    if (location.protocol !== 'file:' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').then(reg=>{
        function promptUpdate(){
          if (!navigator.serviceWorker.controller || byId('update-app')) return;
          const b=document.createElement('button');
          b.id='update-app'; b.className='primary-button'; b.textContent='有新版 · 保存编辑后点击更新';
          b.onclick=()=>{if(reg.waiting){navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});reg.waiting.postMessage('activate');}else location.reload();};
          document.querySelector('main').prepend(b);
        }
        if(reg.waiting) promptUpdate();
        reg.onupdatefound=()=>{const worker=reg.installing;worker.onstatechange=()=>{if(worker.state==='installed')promptUpdate();};};
      }).catch(() => showStatus('无法启用离线缓存。',true));
    }
  }
  function tick() { refreshInsights(state,byId,slots); }
  function update(next) {
    if (next.todayDay !== null && next.todayDay !== state?.todayDay) dayPicker.value = next.todayDay;
    state = next;
    view(daily);
    byId('setup-date').hidden = Boolean(state.semesterMonday);
    const recorded = state.courses.filter(c => c.credits !== undefined);
    const sum = recorded.reduce((n,c) => n+c.credits,0);
    const original = !workspace.id && !recorded.length && state.courses.length===scheduleData.courses.length &&
      state.courses.every(c=>scheduleData.courses.some(base=>base.id===c.id && base.name===c.name));
    byId('credits-label').textContent = original ? '原课表学分' : recorded.length === state.courses.length ? '学期总学分' : '已填学分';
    byId('selected-credits').textContent = original ? selectedCredits : Number(sum.toFixed(2));
    byId('selected-credits').title = '原课表共 ' + selectedCredits + ' 学分 · 当前已填 ' + recorded.length + '/' + state.courses.length;
    byId('undo').hidden=true;
    try {
      byId('term-name').textContent = workspace.id ? ' · ' + workspace.terms().list.find(t=>t.id===workspace.id).name : '';
      byId('remind').hidden = !workspace.needsBackup();
      byId('undo').hidden = !workspace.history().length;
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
