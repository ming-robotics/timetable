function snapshotDifference(before, after) {
  const old = new Map(before.map(c => [c.id, c]));
  const added = [], changed = [];
  for (const course of after) {
    const previous = old.get(course.id);
    if (!previous) added.push(course.name);
    else if (JSON.stringify(previous) !== JSON.stringify(course)) changed.push(course.name);
    old.delete(course.id);
  }
  const removed = Array.from(old.values(), c => c.name);
  return [['新增',added],['修改',changed],['移除',removed]].map(([label, names]) =>
    ' ' + label + ' ' + names.length + (names.length ? '（' + names.join('、') + '）' : '')).join(' · ');
}

function createWorkspace(storage, schedule) {
  const indexKey = 'jxnu-timetable:terms';
  function terms() {
    return JSON.parse(storage.getItem(indexKey) || 'null') || {active:'', list:[{id:'', name:'原学期'}]};
  }
  let id = '';
  try { id = terms().active; } catch { /* Store reports blocked reads on load. */ }
  const key = k => id ? k + ':' + id : k;
  const stateKey = key(COURSE_STORAGE_KEY);
  const backupKey = stateKey + ':backup';
  const historyKey = stateKey + ':history';
  const history = () => JSON.parse(storage.getItem(historyKey) || '[]');
  let undoing = false;
  const mapped = {
    getItem: k => storage.getItem(key(k)),
    setItem(k, value) {
      let snapshot;
      try { snapshot = store.loadBackupSnapshot(); } catch { /* Allow repairs of invalid data. */ }
      storage.setItem(key(k), value);
      // Keep history separate so a full history cannot prevent saving the timetable.
      try {
        const records = history();
        if (undoing) records.shift();
        else if (snapshot) records.unshift({time:Date.now(), snapshot});
        records.splice(12);
        while (records.length) {
          try { storage.setItem(historyKey, JSON.stringify(records)); return; }
          catch { records.pop(); }
        }
        storage.setItem(historyKey, '[]');
      } catch {
        try { storage.setItem(historyKey, '[]'); } catch {}
      }
    },
  };
  const store = createCourseStore(mapped, schedule);
  store.undo = checkpoint => {
    const record = history()[0];
    if (!record) throw new Error('暂无可撤销的记录。');
    undoing = true;
    try { return store.replace(record.snapshot.courses, checkpoint, record.snapshot.semesterMonday); }
    finally { undoing = false; }
  };
  store.markBackup = () => {
    storage.setItem(backupKey, String(Date.now()));
    document.getElementById('remind').hidden = true;
  };
  function switchTerm(next, name, copy) {
    const index = terms();
    if (name !== undefined) {
      if (!name.trim() || index.list.some(term => term.name === name.trim())) throw new Error('请填写不重复的学期名称。');
      next = crypto.getRandomValues(new Uint32Array(4)).join('-');
      const fresh = createCourseStore({
        getItem: k => storage.getItem(k + ':' + next),
        setItem: (k,v) => storage.setItem(k + ':' + next, v),
      }, schedule);
      fresh.replace(copy ? store.load() : [], undefined, '');
      index.list.push({id:next, name:name.trim()});
    }
    storage.setItem(indexKey, JSON.stringify({...index, active:next}));
    location.reload();
  }
  return {store, id, terms, history, switchTerm, indexKey, stateKey, dateKey:key(SEMESTER_STORAGE_KEY),
    needsBackup() {
      const last = Number(storage.getItem(backupKey));
      return storage.getItem(stateKey) && Date.now() - last >= 7 * 86400000;
    },
  };
}

function courseColor(course) {
  const palette = ['#8765d2','#439d89','#6578cc','#5998c9','#c68c39','#ba6a93','#7a89af','#ca7e60'];
  const index = scheduleData.courses.findIndex(c => c.id === course.id);
  return course.color || palette[index < 0 ? [...course.id].reduce((n,c) => n+c.charCodeAt(0),0) % palette.length : index];
}
