const preferenceKey='jxnu:preferences';
const defaultsUI={
  school:scheduleData.school,
  times:[...scheduleData.periods,...scheduleData.evening.map(s=>s.time)],
  palette:['#8765d2','#439d89','#6578cc','#5998c9','#c68c39','#ba6a93','#7a89af','#ca7e60'],
  hidden:[]
};
function checkPreferences(p){
  const n=scheduleData.periods.length;
  if(typeof p.school!=='string'||!p.school.trim()||!Array.isArray(p.times)||p.times.length!==defaultsUI.times.length||
    p.times.some((pair,i)=>!Array.isArray(pair)||pair.length!==2||pair.some(t=>!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))||
      pair[0]>=pair[1]||i>0&&pair[0]<p.times[Math.min(i,n)-1][1])||
    p.times[n][0]!==p.times[n+1][0]||p.times[n][1]>=p.times[n+1][1]||
    !Array.isArray(p.palette)||p.palette.length!==8||p.palette.some(c=>!/^#[\da-f]{6}$/i.test(c))||
    !Array.isArray(p.hidden)||p.hidden.some(v=>!['teacher','room','weeks','remaining'].includes(v)))
    throw Error('请填写学校并按顺序设置时间。晚间两种课须同时开始，三节课更晚结束。');
  return p;
}
let preferences=defaultsUI;
try{preferences=checkPreferences(JSON.parse(localStorage.getItem(preferenceKey))||defaultsUI);}catch{}
scheduleData.school=preferences.school;
scheduleData.palette=preferences.palette;
scheduleData.periods=preferences.times.slice(0,scheduleData.periods.length);
scheduleData.evening=scheduleData.evening.map((s,i)=>({...s,time:preferences.times[scheduleData.periods.length+i]}));
for(const key of preferences.hidden)document.body.classList.add('hide-'+key);

function setupPreferences({byId,open,content,button,error}){
  byId('prefs').onclick=()=>{
    open('个性化设置','<label class="editor-field">学校名称（所有学期）<input maxlength="50" id="school-input"></label><p>卡片显示内容</p>');
    byId('school-input').value=preferences.school;
    for(const [key,label] of Object.entries({teacher:'教师与班级',room:'教室',weeks:'周次',remaining:'剩余课次'})){
      content.insertAdjacentHTML('beforeend','<label><input type="checkbox" value="'+key+'" '+(preferences.hidden.includes(key)?'':'checked')+'> '+label+'</label>');
    }
    content.insertAdjacentHTML('beforeend','<p>默认配色 · 单课自选颜色优先</p><div>'+preferences.palette.map((c,i)=>'<input aria-label="配色 '+(i+1)+'" type="color" value="'+c+'">').join('')+'</div>');
    preferences.times.forEach(([a,b],i)=>{
      const label=i<scheduleData.periods.length?'第 '+(i+1)+' 节':i===scheduleData.periods.length?'10–11 节':'10–12 节';
      content.insertAdjacentHTML('beforeend','<div class="time-pair">'+label+'<input aria-label="'+label+'开始" type="time" value="'+a+'"><input aria-label="'+label+'结束" type="time" value="'+b+'"></div>');
    });
    const values=selector=>[...content.querySelectorAll(selector)].map(i=>i.value);
    function save(p){
      try{localStorage.setItem(preferenceKey,JSON.stringify(checkPreferences(p)));location.reload();}catch(e){error(e);}
    }
    button('保存并刷新',()=>{
      const times=values('[type=time]');
      save({school:byId('school-input').value.trim(),times:preferences.times.map((_,i)=>times.slice(i*2,i*2+2)),palette:values('[type=color]'),hidden:values('input:not(:checked)[type=checkbox]')});
    });
    button('恢复默认设置',()=>save(defaultsUI));
  };
}
