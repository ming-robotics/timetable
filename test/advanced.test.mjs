import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';

const context = createContext({TextEncoder});
for (const module of ['data/schedule','schedule-model','semester-model','course-backup','course-store','workspace','calendar-export']) {
  runInContext(await readFile(new URL('../src/'+module+'.js',import.meta.url),'utf8'),context);
}
const schedule = runInContext('scheduleData',context);
const original = schedule.courses[0];
const odd = {...original,repeat:'odd',notes:'实验',credits:2,color:'#abcdef'};
const even = {...original,id:'even',repeat:'even'};
const monday = '2026-09-07';
function workspace() {
  const map = new Map();
  return context.createWorkspace({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)},schedule);
}

test('单双周交错排课，指定周次精确检测冲突',()=>{
  assert.equal(context.validateCourse(even,[odd],schedule),'');
  assert.match(context.validateCourse({...even,repeat:undefined,weeks:[2,3]},[odd],schedule),/冲突/);
  assert.equal(context.getCoursesForWeek([odd,even],2)[0].id,'even');
  for (const weeks of [[],[0],[17],[1,1],[1.5],['2']]) {
    assert.ok(context.validateCourse({...original,weeks},[],schedule));
  }
});

test('自定义课程属性在备份迁移中保留',()=>{
  const json=context.createCourseBackup({courses:[odd,even],semesterMonday:monday},schedule);
  const restored=context.parseCourseBackup(json,schedule).courses[0];
  for (const key of ['notes','color','repeat','credits']) assert.equal(restored[key],odd[key]);
  assert.match(context.snapshotDifference([original],[restored,even]),/新增 1.*修改 1/);
});

test('临时停调补课原子保存，冲突失败不写入历史',()=>{
  const {store,history}=workspace();
  store.saveSemester(monday);
  store.save(odd,original);
  const moved={...original,id:'move',firstWeek:2,lastWeek:2,day:6};
  assert.throws(()=>store.adjust(odd,1,{...moved,day:0,start:6,end:7}),/冲突/);
  assert.equal(history().length,2);
  store.adjust(odd,1,moved);
  const remaining=store.load().find(c=>c.id===odd.id);
  assert.equal(context.courseWeeks(remaining).join(','),'3,5,7,9,11,13,15');
  store.adjust(remaining,3,{...moved,id:'extra',day:5},true);
  store.adjust(remaining,3,null);
  assert.equal(history()[0].snapshot.semesterMonday,monday);
  assert.equal(context.courseWeeks(store.load().find(c=>c.id===odd.id))[0],5);
  assert.throws(()=>store.adjust(remaining,3,null),/修改或删除/);
});

test('日历范围和提醒只作用于实际排课周',()=>{
  const params={courses:[odd],semesterMonday:monday,fromWeek:2,toWeek:5,alarm:15};
  const {eventCount,content}=context.createCalendarExport(params,schedule);
  assert.equal(eventCount,2);
  assert.equal(content.match(/TRIGGER:-PT15M/g).length,2);
  assert.throws(()=>context.createCalendarExport({...params,toWeek:2},schedule),/没有课程/);
  assert.throws(()=>context.createCalendarExport({...params,alarm:-1},schedule),/提醒时间/);
});

test('连续撤销按保存顺序回退，历史最多保留十二份',()=>{
  const {store,history}=workspace();
  for(let i=1;i<=14;i++) {
    const current=store.load()[0];
    store.save({...current,notes:String(i)},current);
  }
  assert.equal(history().length,12);
  store.undo(store.prepareRestore());
  store.undo(store.prepareRestore());
  assert.equal(store.load()[0].notes,'12');
  assert.equal(history().length,10);
});

context.crypto=globalThis.crypto;
runInContext(await readFile(new URL('../src/planning.js',import.meta.url),'utf8'),context);

test('跨周调休按原日期取课，不重复计算学分',()=>{
  const c={...original,day:0,firstWeek:1,lastWeek:3,credits:2};
  const state={semesterMonday:monday,courses:[c]};
  const result=context.adjustDates(state,'2026-09-13','2026-09-14',monday);
  assert.equal(result.length,3);
  assert.deepEqual([...result[0].weeks],[1,3]);
  assert.equal(result[1].day,6);
  assert.equal(result[2].firstWeek,2);
  assert.equal(result.reduce((n,item)=>n+(item.credits||0),0),2);
  assert.equal(context.adjustDates(state,monday,'2026-09-28','').length,0);
  assert.throws(()=>context.adjustDates(state,'2025-01-01','',''));
});

test('剩余课次在下课时递减，忽略未选周次',()=>{
  const c={...original,day:0,start:1,end:1,weeks:[1,3]};
  assert.equal(context.remaining(c,{week:1,day:0},519),2);
  assert.equal(context.remaining(c,{week:1,day:0},520),1);
  assert.equal(context.remaining(c,{week:3,day:1},0),0);
});

test('损坏的学期索引阻止写入，避免覆盖原学期',()=>{
  const ws=context.createWorkspace({getItem:k=>k==='jxnu-timetable:terms'?'{}':null,setItem:()=>assert.fail('unexpected write')},schedule);
  assert.throws(()=>ws.terms(),/索引/);
  assert.throws(()=>ws.store.replace([]));
});

test('调休来源日在范围内时保留原记录、学分和其他周次',()=>{
  const c={...original,day:0,firstWeek:1,lastWeek:3,credits:3};
  const state={semesterMonday:monday,courses:[c]};
  const result=context.adjustDates(state,monday,'2026-09-08',monday);
  assert.equal(result.length,2);
  assert.equal(result[0].id,c.id);
  assert.equal(result[0].credits,3);
  assert.equal(result[1].credits,undefined);
  assert.equal(result[1].day,1);
  assert.equal(context.adjustDates(state,monday,'',monday)[0],c);
});

function storageFixture(){
  const map=new Map();
  const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  return {map,storage,create:()=>context.createWorkspace(storage,schedule)};
}

test('学期索引写入失败不残留新建学期',()=>{
  const {map,storage,create}=storageFixture();
  const ws=create();
  storage.setItem=(k,v)=>{
    if(k===ws.indexKey) throw Error('索引写入失败');
    map.set(k,v);
  };
  assert.throws(()=>ws.switchTerm(null,'新学期',true),/索引写入失败/);
  assert.equal(map.size,0);
});

test('空间不足时优先保存课表，保存失败保留历史',()=>{
  const {map,storage,create}=storageFixture();
  const ws=create();
  ws.store.saveSemester(monday);
  const previous=new Map(map);
  let blocked=true;
  storage.setItem=(k,v)=>{
    if(k===ws.stateKey && (blocked || ws.history().length)) {
      const e=Error(); e.name='QuotaExceededError';throw e;
    }
    map.set(k,v);
  };
  assert.throws(()=>ws.store.replace([]));
  assert.deepEqual(map,previous);
  blocked=false;
  ws.store.replace([]);
  assert.equal(ws.store.load().length,0);
});

test('学期数据缺失时禁止导出默认课表，允许通过备份恢复',()=>{
  const {map,create}=storageFixture();
  const active='1-2-3-4';
  map.set('jxnu-timetable:terms',JSON.stringify({active,list:[{id:'',name:'原学期'},{id:active,name:'新学期'}]}));
  const ws=create();
  assert.throws(()=>ws.store.loadBackupSnapshot());
  assert.throws(()=>ws.store.saveSemester(monday));
  ws.store.replace([original],ws.store.prepareRestore(),monday);
  assert.equal(ws.store.load().length,1);
  assert.equal(ws.store.loadSemester(),monday);
});
