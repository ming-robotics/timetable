function setupArchive({workspace,open,button,content,error,byId,dialog,reload,withTimetableWrite}){
  const {store,indexKey,stateKey}=workspace;
  const pinKey=stateKey+':pins';
  const pins=()=>JSON.parse(localStorage.getItem(pinKey)||'[]');
  const safe=fn=>async()=>{try{await fn();}catch(e){error(e);}};
  const key=id=>id?COURSE_STORAGE_KEY+':'+id:COURSE_STORAGE_KEY;
  function repair(){
    const list=[{id:'',name:'原学期'}];
    for(const name of Object.keys(localStorage)){
      if(!name.startsWith(COURSE_STORAGE_KEY+':'))continue;
      const id=name.slice(COURSE_STORAGE_KEY.length+1);
      if(!/^\d+-\d+-\d+-\d+$/.test(id))continue;
      list.push({id,name:'找回学期 '+list.length});
    }
    if(!confirm('重建索引，共 '+list.length+' 个学期。将重新命名找回的学期，课程保持原样。'))return;
    localStorage.setItem(indexKey+':damaged',localStorage.getItem(indexKey));
    localStorage.setItem(indexKey,JSON.stringify({active:'',list}));
    location.reload();
  }
  function exportAll(){
    const index=workspace.terms();
    const terms=index.list.map(({id,name})=>{
      if(id && localStorage.getItem(key(id))===null) throw Error('缺少学期数据：'+name+'。已中止备份。');
      const reader=createCourseStore({getItem:k=>localStorage.getItem(id?k+':'+id:k)},scheduleData);
      return {name,backup:JSON.parse(createCourseBackup(reader.loadBackupSnapshot(),scheduleData))};
    });
    downloadFile(JSON.stringify({format:'jxnu-all-v1',terms}),{type:'application/json',filename:'全部学期-'+getCampusDate()+'.json',container:dialog});
    for(const {id} of index.list){
      localStorage.setItem(key(id)+':backup',String(Date.now()));
      localStorage.setItem(key(id)+':backup:dirty','0');
    }
    byId('remind').hidden=true;
  }
  function restoreAll(data){
    if(data?.format!=='jxnu-all-v1'||!Array.isArray(data.terms)||!data.terms.length)throw Error('请选择全学期备份。');
    const index=workspace.terms();
    const items=data.terms.map(({name,backup})=>{
      if(typeof name!=='string'||!name.trim())throw Error('无效的学期名称。');
      const id=crypto.getRandomValues(new Uint32Array(4)).join('-');
      let title=name,n=1;
      while(index.list.some(t=>t.name===title))title=name+' ('+(++n)+')';
      index.list.push({name:title,id});
      return {id,...parseCourseBackup(JSON.stringify(backup),scheduleData)};
    });
    if(!confirm('新增 '+items.length+' 个学期副本，保留当前所有学期？'))return;
    const written=[];
    try{
      for(const {id,courses,semesterMonday} of items){
        const target=createCourseStore({getItem:k=>localStorage.getItem(k+':'+id),setItem:(k,v)=>localStorage.setItem(k+':'+id,v)},scheduleData);
        target.replace(courses,undefined,semesterMonday);
        written.push(key(id));
      }
      localStorage.setItem(indexKey,JSON.stringify(index));
    }catch(e){for(const k of written)localStorage.removeItem(k);throw e;}
    dialog.close();byId('terms').click();
  }
  function show(){
    open('全学期与重要快照','<p>全学期 JSON 包含每个学期的课程和开学日。重要快照仅存于此浏览器，不随自动历史滚动清除。</p>');
    try{workspace.terms();}catch(e){error(e);button('重建学期索引',safe(repair));return;}
    button('下载全学期 JSON',safe(exportAll));
    content.insertAdjacentHTML('beforeend','<label class="editor-field">恢复全学期为副本<input type="file" accept=".json"></label>');
    const file=content.querySelector('input');
    file.onchange=safe(async()=>{
      if(!file.files.length)return;
      const data=JSON.parse(await file.files[0].text());
      await withTimetableWrite(()=>restoreAll(data));
    });
    button('保存当前学期为重要快照',safe(()=>{
      const title=prompt('快照名称',new Date().toLocaleString())?.trim();
      if(!title)return;
      localStorage.setItem(pinKey,JSON.stringify([{title,snapshot:store.loadBackupSnapshot()},...pins()]));
      show();
    }));
    try{
      const checkpoint=store.prepareRestore();
      for(const {title,snapshot} of pins())button('恢复 · '+title,safe(async()=>{
        if(!confirm('用「'+title+'」替换当前学期课程及开学日？'))return;
        await withTimetableWrite(()=>store.replace(snapshot.courses,checkpoint,snapshot.semesterMonday));
        dialog.close();reload('已恢复重要快照。');
      }));
    }catch(e){error(e);}
  }
  byId('archive').onclick=show;
  try{workspace.terms();}catch(e){
    const warning=document.createElement('p');
    warning.textContent=e.message;warning.setAttribute('role','alert');document.querySelector('main').prepend(warning);
  }
}
