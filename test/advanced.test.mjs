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
