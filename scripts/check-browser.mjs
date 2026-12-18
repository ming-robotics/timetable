import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, extname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;

  const windows = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap(root => [
      join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ]);
  const executables = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];
  const pathEntries = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const executable = [
    ...windows,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ...pathEntries.flatMap(root => executables.map(name => join(root, name))),
  ].find(existsSync);
  assert(executable, '未找到 Chrome 或 Chromium。请用 CHROME_PATH 指定浏览器路径。');
  return executable;
}

async function waitFor(check, message) {
  const deadline = Date.now() + 5000;
  do {
    const result = await check();
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail(message);
}

function devtools(socket) {
  let lastId = 0;
  const pending = new Map();
  const events = new EventTarget();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) events.dispatchEvent(new CustomEvent(message.method, { detail: message.params }));
    pending.get(message.id)?.(message);
  });

  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++lastId;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Chrome 未响应 ${method}`));
      }, 5000);
      pending.set(id, ({ error, result }) => {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(new Error(`${method}: ${error.message}`));
        else resolve(result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(fn, ...args) {
    const expression = `(${fn})(...${JSON.stringify(args)})`;
    const response = await call('Runtime.evaluate', { expression, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
    return response.result.value;
  }

  async function navigate(method, params) {
    const loaded = once(events, 'Page.loadEventFired', { signal: AbortSignal.timeout(5000) });
    const [response] = await Promise.all([call(method, params), loaded]);
    assert(!response.errorText, response.errorText);
  }

  return { call, evaluate, navigate, events };
}

async function withChrome(executable, check) {
  const temporaryRoot = resolve(tmpdir());
  const profile = await mkdtemp(join(temporaryRoot, 'schedule-browser-'));
  assert.equal(dirname(resolve(profile)), temporaryRoot);
  const chrome = spawn(executable, [
    '--headless', '--disable-background-networking', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let launchError;
  chrome.on('error', error => { launchError = error; });
  let socket;
  let protocol;
  try {
    const port = await waitFor(async () => {
      if (launchError) throw launchError;
      if (chrome.exitCode !== null) throw new Error(`Chrome 启动失败，退出码为 ${chrome.exitCode}。`);
      const address = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      return address.split(/\r?\n/)[0];
    }, 'Chrome 未启动调试端口。');
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find(target => target.type === 'page');
    assert(page, '找不到 Chrome 测试页面。');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
    protocol = devtools(socket);
    return await check(protocol);
  } finally {
    if (protocol && socket.readyState === WebSocket.OPEN) await protocol.call('Browser.close').catch(() => {});
    socket?.close();
    if (!launchError && chrome.exitCode === null && chrome.signalCode === null) {
      await once(chrome, 'exit', { signal: AbortSignal.timeout(1500) }).catch(() => chrome.kill());
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function preparePage({ call, evaluate, navigate, events }, url, width, height, mobile = false) {
  const errors = [];
  const requests = [];
  events.addEventListener('Runtime.exceptionThrown', ({ detail }) => errors.push(detail.exceptionDetails.text));
  events.addEventListener('Network.requestWillBeSent', ({ detail }) => {
    if (/^https?:/.test(detail.request.url)) requests.push(detail.request.url);
  });
  await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map(method => call(method)));

  async function viewport(width, height, mobile = false) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: 1 });
  }

  async function click(selector, label) {
    if (['#backup-courses','#semester-settings','#export-calendar'].includes(selector)) await click('#more summary');
    const point = await evaluate((selector, label) => {
      const button = [...document.querySelectorAll(selector)].find(node => node.getClientRects().length
        && (!label || node.querySelector('.course-title')?.textContent === label));
      if (!button) return null;
      button.scrollIntoView({ block: 'center', inline: 'nearest' });
      const { x, y, width, height } = button.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }, selector, label ?? '');
    assert(point, `找不到可见控件 ${selector}${label ? ` ${label}` : ''}`);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  }

  const text = selector => evaluate(selector => document.querySelector(selector).textContent.trim(), selector);
  const visibleCourses = () => evaluate(() => [...document.querySelectorAll('.course-title')]
    .filter(node => node.getClientRects().length).map(node => node.textContent));
  const isOpen = selector => evaluate(selector => document.querySelector(selector).open, selector);
  const isVisible = selector => evaluate(selector => Boolean(document.querySelector(selector)?.getClientRects().length), selector);
  const reload = () => navigate('Page.reload');

  async function openCourse(name) {
    if (await isOpen('#course-detail')) await click('#course-detail .close-button');
    await click('.course', name);
    assert(await isOpen('#course-detail'));
  }

  function verifyPage() {
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
  }

  await viewport(width, height, mobile);
  await navigate('Page.navigate', { url });
  return { click, text, visibleCourses, isOpen, isVisible, reload, viewport, openCourse, verifyPage };
}

async function downloadFile({ call, events }, click, directory, selector, extension) {
  await call('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: directory, eventsEnabled: true });
  const completed = new Set();
  const onProgress = ({ detail }) => {
    if (detail.state === 'completed') completed.add(detail.guid);
  };
  events.addEventListener('Browser.downloadProgress', onProgress);
  try {
    const began = once(events, 'Browser.downloadWillBegin', { signal: AbortSignal.timeout(5000) });
    const [download] = await Promise.all([began, click(selector)]);
    const { guid, suggestedFilename } = download[0].detail;
    assert.equal(extname(suggestedFilename).toLowerCase(), extension);
    assert.match(guid, /^[a-f0-9-]+$/i);
    await waitFor(() => completed.has(guid), `没有收到 ${extension} 文件下载完成事件。`);
    const file = join(directory, `timetable-export${extension}`);
    await copyFile(join(directory, guid), file);
    return file;
  } finally {
    events.removeEventListener('Browser.downloadProgress', onProgress);
  }
}

async function checkCalendarDownload(protocol, { click, visibleCourses }, directory, editedName, deletedName) {
  // Move from week 9 to a week that shows neither the short-term course nor the edited evening course.
  await click('#next-week');
  await click('#next-week');
  const names = await visibleCourses();
  assert(!names.includes('工程伦理'));
  assert(!names.includes(editedName));

  const { evaluate } = protocol;
  await evaluate(() => {
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = blob => {
      window.downloadMimeType = blob.type;
      return createObjectURL.call(URL, blob);
    };
  });
  await click('#export-calendar');
  const file = await downloadFile(protocol, click, directory, '#download-calendar', '.ics');
  assert.match(await evaluate(() => window.downloadMimeType), /^text\/calendar(?:\s*;|$)/i);
  const content = (await readFile(file, 'utf8')).replace(/\r\n[ \t]/g, '');
  assert(content.startsWith('BEGIN:VCALENDAR\r\n'));
  assert(content.endsWith('END:VCALENDAR\r\n'));
  const occurrences = [...content.matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)\r\nEND:VEVENT/g)].map(([, event]) =>
    Object.fromEntries(event.split('\r\n').map(line => {
      const split = line.indexOf(':');
      return [line.slice(0, split), line.slice(split + 1)];
    })),
  );
  assert.equal(occurrences.length, 106);
  assert(!occurrences.some(event => event.SUMMARY === deletedName));

  const ethics = occurrences.filter(event => event.SUMMARY === '工程伦理');
  assert.equal(ethics.length, 8);
  assert.deepEqual(ethics.map(event => event.DTSTART).sort(), [
    '20261023T060000Z', '20261030T060000Z', '20261106T060000Z', '20261113T060000Z',
    '20261120T060000Z', '20261127T060000Z', '20261204T060000Z', '20261211T060000Z',
  ]);
  assert(ethics.every(event => event.DTEND === event.DTSTART.replace('T060000Z', 'T073000Z')));

  const evening = occurrences.filter(event => event.SUMMARY === editedName);
  assert.deepEqual(evening.map(event => event.DTSTART).sort(), ['20261220T110000Z', '20261227T110000Z']);
  assert(evening.every(event => event.DTEND === event.DTSTART.replace('T110000Z', 'T132000Z')));
  const machine = occurrences.find(event => event.SUMMARY === '机器学习' && event.DTSTART === '20261020T000000Z');
  assert.equal(machine?.DTEND, '20261020T013000Z');
  assert.equal(machine.LOCATION, '本地修改教室');
}

async function freezeCampusDate({ call }) {
  // Thursday at the university is still Wednesday in the emulated browser time zone.
  await call('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' });
  await call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const NativeDate = Date;
      const fixedNow = NativeDate.parse('2026-12-16T17:05:00Z');
      globalThis.Date = new Proxy(NativeDate, {
        apply: () => new NativeDate(fixedNow).toString(),
        construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [fixedNow], newTarget),
        get: (target, key) => key === 'now' ? () => fixedNow : Reflect.get(target, key),
      });
    })();`,
  });
}

function semesterControls({ evaluate }, { click, isOpen }) {
  const selectedWeek = () => evaluate(() => Number(document.querySelector('#week-picker').value));
  const savedDate = () => evaluate(() => document.querySelector('#semester-start').value);
  const highlightedCourses = () => evaluate(() => [...document.querySelectorAll('.course-today .course-title')]
    .filter(node => node.getClientRects().length).map(node => node.textContent).sort());

  async function openSettings() {
    if (!await isOpen('#semester-dialog')) await click('#semester-settings');
    assert(await isOpen('#semester-dialog'));
  }

  async function saveStart(date) {
    await openSettings();
    await evaluate(date => {
      const input = document.querySelector('#semester-start');
      input.value = date;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, date);
    await click('#save-semester');
  }

  async function waitForWeek(week) {
    await waitFor(async () => await selectedWeek() === week, `课表未切换到预期的周次 ${week}。`);
  }

  return { selectedWeek, savedDate, highlightedCourses, openSettings, saveStart, waitForWeek };
}

const migrationMonday = '2026-10-19';
const thursdayCourses = ['数学物理方法', '硕士研究生思政课（必修）'].sort();

async function checkCourseEditing(protocol, url, directory) {
  const { call, evaluate } = protocol;
  await freezeCampusDate(protocol);
  const page = await preparePage(protocol, url, 1440, 900);
  const { click, text, visibleCourses, isOpen, isVisible, reload, viewport, openCourse, verifyPage } = page;
  const { waitForWeek } = semesterControls(protocol, page);
  const saved = () => waitFor(async () => !await isOpen('#course-editor'), '保存后编辑表单应自动关闭。');
  const slot = (day, start, end = start) => `button.empty-slot[data-day="${day}"][data-start="${start}"][data-end="${end}"]`;
  const desktopSlot = (day, start, end) => `#schedule-rows ${slot(day, start, end)}`;
  const hasSlot = selector => evaluate(selector => Boolean(document.querySelector(selector)), selector);

  async function assertCourseDefaults(defaults) {
    assert(await isOpen('#course-editor'));
    const actual = await evaluate(keys => {
      const fields = document.querySelector('#course-form').elements;
      return Object.fromEntries(keys.map(name => [name, fields.namedItem(name).value]));
    }, Object.keys(defaults));
    assert.deepEqual(actual, Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, String(value)])));
  }

  async function selectWeek(week) {
    await evaluate(week => {
      const picker = document.querySelector('#week-picker');
      picker.value = String(week);
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    }, week);
  }

  async function fill(values) {
    await evaluate(values => {
      const form = document.querySelector('#course-form');
      for (const [name, value] of Object.entries(values)) {
        const field = form.elements.namedItem(name);
        if (!field) throw new Error(`找不到课程字段 ${name}`);
        if (field.type === 'checkbox') field.checked = value;
        else field.value = String(value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, values);
  }

  async function askToDelete(name) {
    await openCourse(name);
    await click('#delete-course');
    assert(await isOpen('#course-delete'));
  }

  async function eveningPlacement(name) {
    return evaluate(name => [...document.querySelectorAll('tr.evening-session')].map(row =>
      [...row.cells].findIndex(cell => [...cell.querySelectorAll('.course-title')]
        .some(title => title.textContent === name))), name);
  }

  const newName = '课程编辑回归测试';
  const editedName = '更新后的晚间课程';
  const deletedName = '工程英语';
  const courseFields = { name: newName, group: '测试班', teacher: '测试教师', room: '测试教室' };
  assert.equal((await visibleCourses()).length, 8);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll('#schedule-heading th')]
    .slice(1).map(day => day.textContent.trim())),
  ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']);
  const eveningRows = await evaluate(() => [...document.querySelectorAll('tr.evening-session')].map(row => ({
    label: row.querySelector('th').textContent.trim(),
    cells: row.cells.length,
    courses: row.querySelectorAll('.course-title').length,
  })));
  assert.deepEqual(eveningRows.map(({ cells, courses }) => [cells, courses]), [[8, 0], [8, 0]]);
  assert.match(eveningRows[0].label, /10\s*[–-]\s*11.*19:00\s*[–-]\s*20:30/s);
  assert.match(eveningRows[1].label, /10\s*[–-]\s*12.*19:00\s*[–-]\s*21:20/s);
  await click('#export-calendar');
  assert.match(await text('#course-status'), /(?:学期设置|第\s*1\s*周)/);

  await click(desktopSlot(5, 3));
  await assertCourseDefaults({ day: 5, timeBlock: 'daytime', start: 3, end: 3, firstWeek: 1, lastWeek: 16 });
  await click('#cancel-editor');
  await click(desktopSlot(5, 10, 11));
  await assertCourseDefaults({ day: 5, timeBlock: 'evening', evening: 11, firstWeek: 1, lastWeek: 16 });
  await click('#cancel-editor');

  const sundayLong = desktopSlot(6, 10, 12);
  assert(await isVisible(sundayLong));
  assert(await evaluate(selector => {
    const button = document.querySelector(selector);
    button.focus();
    return document.activeElement === button;
  }, sundayLong));
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await call('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r', unmodifiedText: '\r' });
  await call('Input.dispatchKeyEvent', { type: 'keyUp', ...enter });
  await assertCourseDefaults({ day: 6, timeBlock: 'evening', evening: 12, firstWeek: 1, lastWeek: 16 });
  await click('#cancel-editor');
  assert.equal((await visibleCourses()).length, 8);
  assert(!(await hasSlot(desktopSlot(0, 4))), '已有课程跨节占用的格子不应提供新增入口。');
  assert(!(await hasSlot(desktopSlot(4, 6))), '全部周次视图应计入任一显示周次的课程。');

  await click('#new-course');
  assert(await isOpen('#course-editor'));
  assert.deepEqual(await evaluate(() => [...document.querySelector('#course-form').elements.day.options]
    .slice(-2).map(option => [option.value, option.textContent.trim()])),
  [['5', '星期六'], ['6', '星期日']]);
  await click('#save-course');
  assert(await evaluate(() => document.querySelector('#course-form').elements.name.validity.valueMissing));
  assert(await isOpen('#course-editor'));
  await fill({ ...courseFields, day: 0, timeBlock: 'daytime', start: 3, end: 4, firstWeek: 1, lastWeek: 2 });
  await click('#save-course');
  const conflict = await waitFor(() => text('#course-form-error'), '周次和节次同时冲突时应提示错误。');
  assert.match(conflict, /数字集成电路设计/);
  assert(await isOpen('#course-editor'));
  assert.equal((await visibleCourses()).length, 8);

  await click('#cancel-editor');
  await selectWeek(9);
  await click(desktopSlot(4, 6));
  await assertCourseDefaults({ day: 4, timeBlock: 'daytime', start: 6, end: 6, firstWeek: 9, lastWeek: 9 });
  await fill({ ...courseFields, end: 7, lastWeek: 10 });
  await click('#save-course');
  await saved();
  assert((await visibleCourses()).includes(newName));
  await selectWeek(0);
  assert((await visibleCourses()).includes('工程伦理'));
  await selectWeek(8);
  assert(!(await visibleCourses()).includes(newName));
  await selectWeek(9);
  assert((await visibleCourses()).includes(newName));
  assert(!(await visibleCourses()).includes('工程伦理'));
  await reload();
  assert.equal((await visibleCourses()).length, 9);

  await viewport(390, 844, true);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll('#mobile-schedule section')]
    .slice(-2).map(section => [section.querySelector('h3').textContent.trim(), section.querySelector('.no-courses')?.textContent])),
  [['星期六', '当天无课'], ['星期日', '当天无课']]);
  assert(await isVisible('.evening'));
  assert.match(await text('.evening'), /19:00\s*[–-]\s*20:30.*19:00\s*[–-]\s*21:20/s);

  await selectWeek(10);
  await click('#mobile-schedule section:last-child .mobile-vacancies summary');
  await click(`#mobile-schedule ${slot(6, 10, 12)}`);
  await assertCourseDefaults({ day: 6, timeBlock: 'evening', evening: 12, firstWeek: 10, lastWeek: 10 });
  await click('#cancel-editor');

  await openCourse(newName);
  await click('#edit-course');
  assert(await evaluate(() => {
    const editor = document.querySelector('#course-editor');
    const { left, right } = editor.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && editor.scrollWidth <= editor.clientWidth;
  }), '手机尺寸下课程编辑表单不应横向溢出。');
  const previousTeacher = await evaluate(() => document.querySelector('#course-form').elements.teacher.value);
  assert.equal(previousTeacher, '测试教师');
  await fill({ name: editedName, teacher: '更新教师', day: 5, timeBlock: 'evening', evening: 11, arranged: true });
  await click('#save-course');
  await saved();
  await openCourse(editedName);
  assert.match(await text('#detail-time'), /星期六.*19:00–20:30/);
  await click('#course-detail .close-button');
  await viewport(1440, 900);
  assert.deepEqual(await eveningPlacement(editedName), [6, -1]);
  assert(!(await hasSlot(desktopSlot(5, 10, 12))), '已占用的第 10–11 节应挡住重叠的第 10–12 节。');

  await openCourse(editedName);
  await click('#edit-course');
  await fill({ day: 6, evening: 12 });
  await click('#save-course');
  await saved();
  assert.deepEqual(await eveningPlacement(editedName), [-1, 7]);
  assert(!(await hasSlot(sundayLong)));
  assert(!(await hasSlot(desktopSlot(6, 10, 11))), '已占用的第 10–12 节应挡住重叠的第 10–11 节。');
  await selectWeek(10);
  assert((await visibleCourses()).includes(editedName));
  await selectWeek(11);
  assert(!(await visibleCourses()).includes(editedName));
  assert(await isVisible(sundayLong));
  assert(await isVisible(desktopSlot(6, 10, 11)));
  await reload();
  assert(!(await visibleCourses()).includes(newName));
  await openCourse(editedName);
  assert.match(await text('#detail-time'), /星期日.*19:00–21:20/);
  assert.equal(await text('#detail-teacher'), '更新教师');
  assert.match(await text('#detail-class'), /人工安排/);

  await askToDelete(editedName);
  await click('#cancel-delete');
  assert(!(await isOpen('#course-delete')));
  await reload();
  assert((await visibleCourses()).includes(editedName));

  await openCourse('机器学习');
  await click('#edit-course');
  await fill({ room: '本地修改教室' });
  await click('#save-course');
  await saved();
  await reload();
  await openCourse('机器学习');
  assert.equal(await text('#detail-room'), '本地修改教室');
  await askToDelete(deletedName);
  await click('#confirm-delete');
  await waitFor(async () => !(await visibleCourses()).includes(deletedName), '确认后应删除预置课程。');
  await reload();
  assert.equal((await visibleCourses()).length, 8);
  assert(!(await visibleCourses()).includes(deletedName));

  await evaluate(date => localStorage.setItem('jxnu-timetable:semester', date), migrationMonday);
  await reload();
  await waitForWeek(9);
  await selectWeek(16);
  assert(!(await visibleCourses()).includes(editedName));
  await click('#backup-courses');
  assert(await isOpen('#course-backup-dialog'));
  const backupFile = await downloadFile(protocol, click, directory, '#export-courses', '.json');
  const backup = JSON.parse(await readFile(backupFile, 'utf8'));
  assert.equal(backup.format, 'jxnu-timetable-backup');
  assert.equal(backup.version, 2);
  assert.equal(backup.semesterMonday, migrationMonday);
  assert.equal(backup.courses.length, 8);
  assert(backup.courses.some(course => course.name === editedName && course.teacher === '更新教师'));
  assert(backup.courses.some(course => course.name === '机器学习' && course.room === '本地修改教室'));
  assert(!backup.courses.some(course => course.name === deletedName));
  await click('#close-backup');

  await selectWeek(0);
  await askToDelete(editedName);
  await click('#confirm-delete');
  await waitFor(async () => !(await visibleCourses()).includes(editedName), '确认后应删除课程。');
  await reload();
  await waitForWeek(9);
  await selectWeek(0);
  assert.equal((await visibleCourses()).length, 7);
  assert(!(await visibleCourses()).includes(editedName));
  verifyPage();
  return { backupFile, backup, editedName, deletedName };
}

async function checkCourseRestoration(protocol, url, directory, files, { editedName, deletedName, legacyRoom }) {
  const { call, evaluate } = protocol;
  await freezeCampusDate(protocol);
  const page = await preparePage(protocol, url, 1440, 900);
  const { click, text, visibleCourses, isOpen, isVisible, reload, openCourse, verifyPage } = page;
  const { selectedWeek, savedDate, highlightedCourses, openSettings, saveStart, waitForWeek } =
    semesterControls(protocol, page);
  const storageKey = 'jxnu-timetable:courses';
  const storedData = () => evaluate(key => localStorage.getItem(key), storageKey);

  async function selectBackup(file) {
    const { root } = await call('DOM.getDocument');
    const { nodeId } = await call('DOM.querySelector', { nodeId: root.nodeId, selector: '#import-courses' });
    assert(nodeId, '找不到备份文件选择控件。');
    await call('DOM.setFileInputFiles', { nodeId, files: [file] });
  }

  async function assertOriginalCourses() {
    const names = await visibleCourses();
    assert.equal(names.length, 8);
    assert(names.includes(deletedName));
    assert(!names.includes(editedName));
    assert.equal(await selectedWeek(), 0);
    assert.deepEqual(await highlightedCourses(), []);
  }

  async function assertRestoredCourses(room = '本地修改教室') {
    const names = await visibleCourses();
    assert(names.includes(editedName));
    assert(!names.includes(deletedName));
    await openCourse(editedName);
    assert.match(await text('#detail-time'), /星期日.*19:00–21:20/);
    assert.equal(await text('#detail-teacher'), '更新教师');
    await openCourse('机器学习');
    assert.equal(await text('#detail-room'), room);
    await click('#course-detail .close-button');
  }

  async function assertRestoredSemester(date, week) {
    await waitForWeek(week);
    assert.deepEqual(await highlightedCourses(), week ? thursdayCourses : []);
    await openSettings();
    assert.equal(await savedDate(), date);
    await click('#close-semester');
  }

  async function openBackup(file) {
    await click('#backup-courses');
    assert(await isOpen('#course-backup-dialog'));
    await selectBackup(file);
    await waitFor(() => isVisible('#backup-review'), '有效备份应显示恢复确认。');
  }

  async function confirmRestore() {
    await click('#confirm-restore');
    await waitFor(async () => !await isOpen('#course-backup-dialog'), '确认后应完成备份恢复。');
  }

  await assertOriginalCourses();
  await click('#backup-courses');
  assert(await isOpen('#course-backup-dialog'));
  await selectBackup(files.invalidFile);
  await waitFor(() => isVisible('#backup-error'), '导入无效 JSON 时应提示错误。');
  assert(!(await isVisible('#backup-review')));
  await assertOriginalCourses();

  await selectBackup(files.backupFile);
  await waitFor(() => isVisible('#backup-review'), '导入有效备份后应先展示恢复确认。');
  assert.match(await text('#backup-review'), /8\s*门/);
  assert.match(await text('#backup-review'), new RegExp(migrationMonday));
  await assertOriginalCourses();
  assert.equal(await storedData(), null);
  await click('#cancel-restore');
  assert(!(await isVisible('#backup-review')));
  await assertOriginalCourses();

  await reload();
  await assertOriginalCourses();
  await openBackup(files.backupFile);
  await confirmRestore();
  await assertRestoredSemester(migrationMonday, 9);
  await reload();
  await assertRestoredSemester(migrationMonday, 9);
  await assertRestoredCourses();
  await checkCalendarDownload(protocol, page, directory, editedName, deletedName);

  const malformedStorage = '{ local data is unreadable';
  await evaluate((key, value) => localStorage.setItem(key, value), storageKey, malformedStorage);
  await reload();
  await assertOriginalCourses();
  await openBackup(files.backupFile);
  assert.match(await text('#backup-review'), /无法读取|无法解析/);
  assert.equal(await storedData(), malformedStorage);
  await assertOriginalCourses();
  await confirmRestore();
  await reload();
  await assertRestoredSemester(migrationMonday, 9);
  await assertRestoredCourses();

  const targetMonday = '2026-10-12';
  await saveStart(targetMonday);
  await waitForWeek(10);
  const beforeLegacy = await storedData();
  await openBackup(files.legacyFile);
  assert.match(await text('#backup-review'), /保留[^。]*学期|学期[^。]*保留/);
  assert.equal(await storedData(), beforeLegacy);
  await confirmRestore();
  await assertRestoredSemester(targetMonday, 10);
  await reload();
  await assertRestoredSemester(targetMonday, 10);
  await assertRestoredCourses(legacyRoom);

  await openBackup(files.clearFile);
  await confirmRestore();
  await assertRestoredSemester('', 0);
  await reload();
  await assertRestoredSemester('', 0);
  await assertRestoredCourses();
  verifyPage();
}

async function checkSemesterSettings(protocol, url) {
  await freezeCampusDate(protocol);
  const page = await preparePage(protocol, url, 1440, 900);
  const { click, text, isOpen, isVisible, reload, viewport, verifyPage } = page;
  const { selectedWeek, savedDate, highlightedCourses, openSettings, saveStart, waitForWeek } =
    semesterControls(protocol, page);

  assert.equal(await selectedWeek(), 0);
  assert.deepEqual(await highlightedCourses(), []);

  await saveStart('2026-12-01');
  await waitFor(() => isVisible('#semester-error'), '第 1 周起始日期不为周一时应提示错误。');
  assert.match(await text('#semester-error'), /周一|星期一/);
  assert.equal(await selectedWeek(), 0);
  assert(await isOpen('#semester-dialog'));

  await saveStart('2026-11-30');
  await waitForWeek(3);
  assert.match(await text('#semester-status'), /第\s*3\s*周/);
  assert.match(await text('#semester-status'), /2026-12-17|12\s*月\s*17\s*日|12[/.-]17/);
  assert.deepEqual(await highlightedCourses(), thursdayCourses);

  await click('#next-week');
  assert.equal(await selectedWeek(), 4);
  assert.deepEqual(await highlightedCourses(), []);
  await click('#return-current-week');
  assert.equal(await selectedWeek(), 3);
  assert.deepEqual(await highlightedCourses(), thursdayCourses);

  await click('#previous-week');
  assert.equal(await selectedWeek(), 2);
  await viewport(390, 844, true);
  await reload();
  await waitForWeek(3);
  assert.deepEqual(await highlightedCourses(), thursdayCourses);
  await openSettings();
  assert.equal(await savedDate(), '2026-11-30');

  await saveStart('2026-12-21');
  await waitForWeek(0);
  await waitFor(async () => /未开始|还未开学|开始前/.test(await text('#semester-status')),
    '学期开始前应说明当前暂无教学周。');
  assert.deepEqual(await highlightedCourses(), []);
  await saveStart('2026-08-03');
  await waitForWeek(0);
  await waitFor(async () => /已结束|已经结束/.test(await text('#semester-status')),
    '学期结束后应说明当前暂无教学周。');
  assert.deepEqual(await highlightedCourses(), []);

  await saveStart('2026-11-30');
  await waitForWeek(3);
  await openSettings();
  await click('#clear-semester');
  await waitForWeek(0);
  await reload();
  assert.equal(await selectedWeek(), 0);
  assert.deepEqual(await highlightedCourses(), []);
  await openSettings();
  assert.equal(await savedDate(), '');
  verifyPage();
}

const chrome = findChrome();
const entries = process.argv.length > 2 ? process.argv.slice(2) : ['index.html'];
for (const entry of entries) {
  const file = resolve(entry);
  assert(existsSync(file), `找不到课表文件 ${file}`);
  const url = pathToFileURL(file).href;
  const temporaryRoot = resolve(tmpdir());
  const directory = await mkdtemp(join(temporaryRoot, 'schedule-backup-'));
  assert.equal(dirname(resolve(directory)), temporaryRoot);
  try {
    const { backupFile, backup, editedName, deletedName } =
      await withChrome(chrome, protocol => checkCourseEditing(protocol, url, directory));
    const invalidFile = join(directory, 'invalid.json');
    const legacyFile = join(directory, 'course-only-v1.json');
    const clearFile = join(directory, 'no-semester-v2.json');
    const legacyRoom = '旧版备份里的教室';
    const legacy = {
      format: backup.format,
      version: 1,
      exportedAt: backup.exportedAt,
      courses: backup.courses.map(course => course.name === '机器学习' ? { ...course, room: legacyRoom } : course),
    };
    await Promise.all([
      writeFile(invalidFile, '{ invalid', 'utf8'),
      writeFile(legacyFile, JSON.stringify(legacy), 'utf8'),
      writeFile(clearFile, JSON.stringify({ ...backup, semesterMonday: null }), 'utf8'),
    ]);
    await withChrome(chrome, protocol => checkCourseRestoration(protocol, url, directory,
      { backupFile, invalidFile, legacyFile, clearFile }, { editedName, deletedName, legacyRoom }));
    await withChrome(chrome, protocol => checkSemesterSettings(protocol, url));
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log(`已验证空白格排课、周末晚间排课、课程编辑、学期设置、备份恢复和日历下载（${entry}）`);
}

async function checkAdvanced(protocol,url) {
  const {evaluate}=protocol;
  const {click,openCourse,viewport,verifyPage,text}=await preparePage(protocol,url,1280,900);
  await evaluate(()=>{
    const old=downloadFile;
    downloadFile=blob=>{
      downloadFile=old;
      createImageBitmap(blob).then(image=>window.posterWidth=image.width);
    };
    document.querySelector('#poster').click();
    document.querySelector('#no-room').click();
    document.querySelector('#no-teacher').click();
    document.querySelector('#tool-content button').click();
  });
  await waitFor(()=>evaluate(()=>window.posterWidth===1080),'PNG 长图导出失败');
  await evaluate(()=>document.querySelector('#stats').click());
  assert.equal(await evaluate(()=>document.querySelectorAll('#tool-content button').length),16);
  await evaluate(()=>{
    document.querySelector('#tools').close();
    document.querySelector('#find-course').click();
    const input=document.querySelector('#query');
    input.value='机器学习';
    input.oninput();
    document.querySelector('.search-results button').click();
  });
  assert.equal(await text('#detail-title'),'机器学习');
  await click('#edit-course');
  await evaluate(()=>{
    const f=document.querySelector('#course-form').elements;
    f.pattern.value='odd';
    f.credits.value='2.5';
    f.notes.value='周记';
    f.color.value='#be524d';
  });
  await click('#save-course');
  await waitFor(async()=>await text('#selected-credits')==='2.5','学分未更新');
  await openCourse('机器学习');
  assert.equal(await text('#detail-notes'),'周记');
  await click('#adjust');
  await click('#tool-content .danger-outline');
  await waitFor(async()=> (await text('#course-status')).includes('取消该次'),'停课失败');
  await evaluate(()=>{
    document.querySelector('#prefs').click();
    document.querySelector('#school-input').value='';
    document.querySelector('#tool-content button').click();
  });
  assert(await evaluate(()=>document.querySelector('#tool-error').getClientRects().length>0));
  await evaluate(()=>document.querySelector('#tools').close());
  await click('#undo');
  await waitFor(async()=> (await text('#course-status')).includes('已恢复'),'撤销失败');
  await openCourse('机器学习');
  assert.match(await text('#detail-weeks'),/单周/);
  await click('#course-detail .close-button');
  await viewport(360,760,true);
  await click('#daily');
  assert.equal(await evaluate(()=>document.querySelectorAll('#mobile-schedule section:not([hidden])').length),1);
  await click('#weekly');
  await click('#more summary');
  await evaluate(()=>{const a=document.querySelector('#appearance'); a.value='dark'; a.onchange();});
  assert(await evaluate(()=>document.documentElement.classList.contains('dark')));
  assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert(await evaluate(()=>document.querySelector('#dock').offsetHeight>0));
  await evaluate(()=>document.querySelector('#prefs').click());
  assert(await evaluate(()=>document.querySelector('#tools').scrollWidth<=document.querySelector('#tools').clientWidth));
  await evaluate(()=>{
    document.querySelector('#tools').close();
    document.querySelector('#more').open=true;
  });
  await click('#terms');
  await evaluate(()=>document.querySelector('#term-input').value='秋季');
  const loaded = once(protocol.events,'Page.loadEventFired',{signal:AbortSignal.timeout(5000)});
  await click('#tool-content button:last-child');
  await loaded;
  assert.equal(await text('#course-count'),'0');
  await click('#more summary');
  await click('#terms');
  const returned = once(protocol.events,'Page.loadEventFired',{signal:AbortSignal.timeout(5000)});
  await click('#tool-content button');
  await returned;
  assert.equal(await text('#selected-credits'),'2.5');
  await evaluate(()=>{
    const previous=downloadFile;
    let payload;
    downloadFile=value=>{payload=value;};
    document.querySelector('#archive').click();
    document.querySelector('#tool-content button').click();
    downloadFile=previous;
    const file=document.querySelector('#tool-content input');
    const data=new DataTransfer();
    data.items.add(new File([payload],'archive.json'));
    file.files=data.files;
    const ask=window.confirm;
    window.confirm=()=>true;
    file.onchange().finally(()=>{window.confirm=ask;});
  });
  await waitFor(()=>evaluate(()=>JSON.parse(localStorage.getItem('jxnu-timetable:terms')).list.length===4),'全学期副本未恢复');
  assert.equal(await evaluate(()=>{
    const list=JSON.parse(localStorage.getItem('jxnu-timetable:terms')).list;
    return JSON.parse(localStorage.getItem('jxnu-timetable:courses:'+list[2].id)).edits[0].credits;
  }),2.5);
  verifyPage();
}

async function checkOffline(chrome) {
  const {createServer}=await import('node:http');
  const mime={'.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.html':'text/html','.png':'image/png'};
  let revised=false;
  const server=createServer(async(req,res)=>{
    const file=new URL(req.url,'http://localhost').pathname.slice(1);
    if (!/^(src\/[\w/-]+\.\w+|sw\.js|index\.html|manifest\.webmanifest|icon-\d+\.png)$/.test(file)) return res.writeHead(404).end();
    try {
      let bytes=await readFile(file);
      if(revised && file==='sw.js') bytes=bytes.toString().replace('const cacheName = prefix +',"const cacheName = prefix + 'revised-' +");
      res.writeHead(200,{'Content-Type':mime[extname(file)]}).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    await withChrome(chrome,async protocol=>{
      const {reload,text}=await preparePage(protocol,'http://127.0.0.1:'+server.address().port+'/index.html',412,860,true);
      await waitFor(()=>protocol.evaluate(()=>!!navigator.serviceWorker.controller),'离线缓存未激活');
      revised=true;
      await protocol.evaluate(()=>{navigator.serviceWorker.ready.then(reg=>reg.update());});
      await waitFor(()=>protocol.evaluate(()=>!!document.querySelector('#update-app')),'未发现离线更新');
      const refreshed=once(protocol.events,'Page.loadEventFired',{signal:AbortSignal.timeout(8000)});
      await protocol.evaluate(()=>document.querySelector('#update-app').click());
      await refreshed;
      const manifest=await protocol.call('Page.getAppManifest');
      assert.deepEqual(manifest.errors,[]);
      await protocol.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
      await protocol.evaluate(()=>history.replaceState(null,'','./?from=home'));
      await reload();
      assert.equal(await text('#course-count'),'8');
    });
  } finally { server.close(); }
}
await withChrome(chrome,protocol=>checkAdvanced(protocol,pathToFileURL(resolve(entries[0])).href));
await checkOffline(chrome);
console.log('已验证单周编辑、停课、撤销、日视图、深色模式、学期切换及离线重载');

async function checkTouch(protocol,url){
  const {evaluate,call}=protocol;
  const {viewport,verifyPage}=await preparePage(protocol,url,320,640,true);
  await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  for(const [width,height] of [[320,640],[360,740],[390,844],[430,932],[844,390]]){
    await viewport(width,height,true);
    const issues=await evaluate(()=>{
      const issues=[];
      const $=s=>document.querySelector(s);
      if(document.documentElement.scrollWidth>innerWidth)issues.push('页面横向溢出');
      if($('#page-title').scrollWidth>$('#page-title').clientWidth)issues.push('标题截断');
      for(const el of document.querySelectorAll('.week-arrow,#views button,.mobile-vacancies summary,#dock button')){
        if(el.offsetWidth<44||el.offsetHeight<44)issues.push(el.outerHTML.slice(0,60));
      }
      for(const id of ['new-course','prefs','archive','find-course']){
        $('#'+id).click();
        const dialog=$('dialog[open]');
        if(dialog.scrollWidth>dialog.clientWidth||dialog.offsetHeight>innerHeight)issues.push(id);
        dialog.close();
      }
      return issues;
    });
    assert.deepEqual(issues,[],width+'px '+issues.join(','));
  }
  await viewport(390,844,true);
  const touch=(type,point)=>call('Input.dispatchTouchEvent',{type,touchPoints:point?[point]:[]});
  async function center(selector){
    return evaluate(selector=>{
      const el=document.querySelector(selector);
      const {x,y,width,height}=el.getBoundingClientRect();
      return {x:x+width/2,y:y+height/2};
    },selector);
  }
  async function tap(selector,duration=60){
    await touch('touchStart',await center(selector));
    await delay(duration);
    await touch('touchEnd');
    await delay(120);
  }
  const card='#mobile-schedule .course';
  await evaluate(()=>window.scrollTo(0,300));
  await delay(100);
  await tap('#dock [data-go=more]');
  assert(await evaluate(()=>document.querySelector('#more').open && scrollY===300));
  await tap('#dock [data-go=more]');
  await tap(card);
  assert(await evaluate(()=>document.querySelector('#course-detail').open));
  await tap('#course-detail .close-button');
  await tap(card,680);
  assert(await evaluate(()=>document.querySelector('#course-editor').open));
  await evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
  async function swipe(dx,dy){
    const {x,y}=await center(card);
    await touch('touchStart',{x,y});
    for(let i=1;i<=6;i++){
      await touch('touchMove',{x:x+dx*i/6,y:y+dy*i/6});
      await delay(35);
    }
    await touch('touchEnd');
    await delay(250);
  }
  await swipe(-120,4);
  assert(await evaluate(()=>document.querySelector('#week-picker').value==='1'&&!document.querySelector('dialog[open]')));
  await evaluate(()=>window.scrollTo(0,260));
  await swipe(6,-100);
  assert(await evaluate(()=>scrollY>260&&document.querySelector('#week-picker').value==='1'&&!document.querySelector('dialog[open]')));
  verifyPage();
}
await withChrome(chrome,protocol=>checkTouch(protocol,pathToFileURL(resolve(entries[0])).href));
console.log('已验证手机横竖屏布局、底栏菜单、短按、长按、切周和纵向滚动');
