function remaining(course,position,now) {
  if(position.state==='after') return 0;
  if(!position.week) return courseWeeks(course).length;
  const [h,m]=getCourseTimeRange(scheduleData.periods,course,scheduleData.evening)[1].split(':').map(Number);
  return courseWeeks(course).filter(w=>w>position.week || w===position.week &&
    (course.day>position.day || course.day===position.day && now<h*60+m)).length;
}

function adjustDates(state,start,end,source) {
  const {semesterMonday,courses}=state;
  const dates=Array.from({length:scheduleData.weekCount},(_,i)=>getSemesterWeekDates(semesterMonday,i+1)).flat();
  const a=dates.indexOf(start), b=dates.indexOf(end||start), from=dates.indexOf(source);
  if(a<0 || b<a || source && from<0) throw Error('请选择学期内的有效日期，结束日不能早于开始日。');
  const result=[];
  for(const c of courses){
    const weeks=courseWeeks(c);
    const kept=weeks.filter(w=>{const d=(w-1)*7+c.day;return d<a||d>b||d===from;});
    const copies=[];
    if(source && c.day===from%7 && weeks.includes(1+Math.floor(from/7))){
      for(let i=a;i<=b;i++){
        if(i===from) continue;
        const week=1+Math.floor(i/7);
        const copy={...c,id:'shift-'+crypto.getRandomValues(new Uint32Array(4)).join('-'),day:i%7,firstWeek:week,lastWeek:week};
        delete copy.weeks; delete copy.repeat; delete copy.credits;
        copies.push(copy);
      }
    }
    if(kept.length===weeks.length) result.push(c);
    else if(kept.length) result.push({...c,weeks:kept,repeat:undefined});

    result.push(...copies);
  }
  validateCourseSnapshot(result,scheduleData);
  return result;
}

function setupPlanning(ui){
  const {byId,workspace,open,content,button,error,dialog,get,withTimetableWrite,reload,selectWeek}=ui;
  const {weekdays,weekCount}=scheduleData;
  const line=value=>{const p=document.createElement('p');p.textContent=value;content.append(p);};
  byId('find-course').onclick=()=>{
    open('查找课程','<input type="search" id="query" placeholder="课程名、教师或教室" aria-label="搜索课程">');
    const input=byId('query');
    const results=document.createElement('div');
    results.className='search-results';
    content.append(results);
    input.oninput=()=>{
      results.replaceChildren();
      const matches=get().courses.filter(c=>[c.name,c.teacher,c.room].join(' ').toLowerCase().includes(input.value.trim().toLowerCase()));
      if(!matches.length) line('没有匹配的课程');
      for(const c of matches) button([c.name,c.teacher,c.room,weekdays[c.day],courseWeekLabel(c)].filter(Boolean).join(' · '),()=>{
        dialog.close();
        if(get().week && !courseWeeks(c).includes(get().week))selectWeek(0);
        Array.from(document.querySelectorAll('.course')).find(el=>el.dataset.courseId===c.id)?.click();
      });
      while(results.nextSibling) results.append(results.nextSibling);
    };
    input.oninput();input.focus();
  };
  byId('stats').onclick=()=>{
    open('课程统计');
    const {courses,position}=get();
    const date=new Date(Date.now()+28800000);
    const now=date.getUTCHours()*60+date.getUTCMinutes();
    line(byId('credits-label').textContent+' '+byId('selected-credits').textContent+' · '+(position.week?'含正在上的课 · ':'')+(position.state==='unset'?'计划 ':'剩余 ')+courses.reduce((n,c)=>n+remaining(c,position,now),0)+' 次');
    for(let w=1;w<=weekCount;w++){
      const list=getCoursesForWeek(courses,w);
      const hours=weekdays.map((_,d)=>list.reduce((n,c)=>n+(c.day===d?c.end-c.start+1:0),0));
      const max=Math.max(...hours);
      button('第 '+w+' 周 · '+hours.reduce((a,b)=>a+b)+' 课时'+(max?' · 最忙 '+weekdays.filter((_,d)=>hours[d]===max).join('、')+' '+max+' 节':''),()=>{dialog.close();selectWeek(w);});
    }
    for(const c of courses) line(c.name+' · '+weekdays[c.day]+' · '+(position.state==='unset'?'计划 ':'剩余 ')+remaining(c,position,now)+' 次');
  };
  byId('holiday').onclick=()=>{
    open('节假日与调休');
    const state=get();
    if(!state.semesterMonday) return line('请先设置开学日。');
    line('将覆盖目标日期的全部课程。来源留空表示停课，填写则每天照搬来源日课程，来源日保留。');
    for(const label of ['开始日','结束日（默认同一天）','照常上哪天的课（可选）']){
      content.insertAdjacentHTML('beforeend','<label class="editor-field">'+label+'<input type="date"></label>');
    }
    try{
      const checkpoint=workspace.store.prepareRestore();
      const saved=workspace.store.loadBackupSnapshot();
      if(saved.semesterMonday!==state.semesterMonday || JSON.stringify(saved.courses)!==JSON.stringify(state.courses))
        throw Error('本地课表已变更，请刷新后再进行调休。');
      button('预览调整',async()=>{
        try{
          const args=[...content.querySelectorAll('input')].map(i=>i.value);
          const result=adjustDates(state,...args);
          if(JSON.stringify(result)===JSON.stringify(state.courses)) throw Error('所选日期无需调整，课表未更改。');
          if(!confirm(args[0]+' 至 '+(args[1]||args[0])+' · '+(args[2]?'按 '+args[2]+' 上课':'停课')+'\n'+snapshotDifference(state.courses,result)+'\n完全移除的记录也会移除其学分，确认保存？'))return;
          await withTimetableWrite(()=>workspace.store.replace(result,checkpoint,state.semesterMonday));
          dialog.close();reload('调休已保存，可撤销。');
        }catch(e){error(e);}
      });
    }catch(e){error(e);}
  };
  byId('focus-mode').onclick=byId('leave-focus').onclick=()=>{
    byId('leave-focus').hidden=!document.body.classList.toggle('immersive');
    window.dispatchEvent(new Event('resize'));
  };
  byId('dock').onclick=e=>{
    const id=e.target.dataset.go;
    if(!id)return;
    if(id==='more'){
      e.stopPropagation();
      const more=byId('more');
      more.classList.add('from-dock');
      more.open=!more.open;
      if(more.open) more.querySelector('.menu').scrollTop=0;
      return;
    }
    if(id==='return-current-week'){
      if(get().position.week){
        byId('return-current-week').click();
        if(!byId('chosen-day').hidden){
          byId('chosen-day').value=get().position.day;
          byId('daily').click();
        }
        byId('overview').scrollIntoView({block:'start'});
      }else if(!get().semesterMonday)byId('semester-settings').click();
      else window.scrollTo(0,0);
      return;
    }
    byId(id).click();
  };
  setupPreferences(ui);
  setupArchive(ui);
  byId('poster').onclick=()=>{
    open('高清课表长图','<label><input type="checkbox" id="no-teacher"> 隐藏教师</label><label><input type="checkbox" id="no-room"> 隐藏教室</label>');
    button('下载 PNG',()=>{try{drawPoster(get(),byId('no-teacher').checked,byId('no-room').checked,dialog,error);}catch(e){error(e);}});
  };
}

function drawPoster(state,hideTeacher,hideRoom,dialog,error){
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
  const rows=[];
  function add(text,size,color='#222444'){
    ctx.font=size+'px sans-serif';
    let line='';
    for(const ch of text){
      if(ctx.measureText(line+ch).width>950){rows.push({line,size,color});line='';}
      line+=ch;
    }
    rows.push({line,size,color});
  }
  add(scheduleData.school+' · '+(state.week?formatWeekRange(state.week):'全部周次'),48);
  state.coursesByDay.forEach((list,d)=>{
    add(scheduleData.weekdays[d],38,'#6546bc');
    if(!list.length)add('当天无课',28);
    for(const c of list){
      add(getCourseTime(scheduleData.periods,c,scheduleData.evening)+'   '+c.name,34);
      add([!hideRoom&&c.room,!hideTeacher&&c.teacher,courseWeekLabel(c)].filter(Boolean).join(' · '),27,'#526181');
    }
  });
  canvas.width=1080;canvas.height=120+rows.reduce((n,r)=>n+r.size+26,0);
  if(canvas.height>30000)throw Error('图片过长，请按周导出。');
  ctx.fillStyle='#faf9ff';ctx.fillRect(0,0,1080,canvas.height);
  let y=42;
  for(const {line,size,color} of rows){
    ctx.fillStyle=color;ctx.font=(size>=38?'bold ':'')+size+'px sans-serif';ctx.fillText(line,64,y+=size+26);
  }
  canvas.toBlob(blob=>{
    if(!blob)return error(Error('图片生成失败，请按周导出。'));
    downloadFile(blob,{filename:'课表.png',type:'image/png',container:dialog});dialog.close();
  });
}
