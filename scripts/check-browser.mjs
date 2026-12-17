import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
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
    await check(protocol);
  } finally {
    if (protocol && socket.readyState === WebSocket.OPEN) await protocol.call('Browser.close').catch(() => {});
    socket?.close();
    if (!launchError && chrome.exitCode === null && chrome.signalCode === null) {
      await once(chrome, 'exit', { signal: AbortSignal.timeout(1500) }).catch(() => chrome.kill());
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

async function checkCourseEditing({ call, evaluate, navigate, events }, url) {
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
  const saved = () => waitFor(async () => !await isOpen('#course-editor'), '保存后编辑表单应自动关闭。');
  const reload = () => navigate('Page.reload');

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

  async function openCourse(name) {
    if (await isOpen('#course-detail')) await click('#course-detail .close-button');
    await click('.course', name);
    assert(await isOpen('#course-detail'));
  }

  async function askToDelete(name) {
    await openCourse(name);
    await click('#delete-course');
    assert(await isOpen('#course-delete'));
  }

  const newName = '课程编辑回归测试';
  const editedName = '更新后的晚间课程';
  await viewport(1440, 900);
  await navigate('Page.navigate', { url });
  assert.equal((await visibleCourses()).length, 8);

  await click('#new-course');
  assert(await isOpen('#course-editor'));
  await click('#save-course');
  assert(await evaluate(() => document.querySelector('#course-form').elements.name.validity.valueMissing));
  assert(await isOpen('#course-editor'));
  await fill({ name: newName, group: '测试班', teacher: '测试教师', room: '测试教室', day: 0, timeBlock: 'daytime', start: 3, end: 4, firstWeek: 1, lastWeek: 2 });
  await click('#save-course');
  const conflict = await waitFor(() => text('#course-form-error'), '周次和节次同时冲突时应提示错误。');
  assert.match(conflict, /数字集成电路设计/);
  assert(await isOpen('#course-editor'));
  assert.equal((await visibleCourses()).length, 8);

  await fill({ day: 4, start: 6, end: 7, firstWeek: 9, lastWeek: 10 });
  await click('#save-course');
  await saved();
  assert((await visibleCourses()).includes(newName));
  assert((await visibleCourses()).includes('工程伦理'));
  await selectWeek(8);
  assert(!(await visibleCourses()).includes(newName));
  await selectWeek(9);
  assert((await visibleCourses()).includes(newName));
  assert(!(await visibleCourses()).includes('工程伦理'));
  await reload();
  assert.equal((await visibleCourses()).length, 9);

  await viewport(390, 844, true);
  await openCourse(newName);
  await click('#edit-course');
  assert(await evaluate(() => {
    const editor = document.querySelector('#course-editor');
    const { left, right } = editor.getBoundingClientRect();
    return left >= 0 && right <= innerWidth && editor.scrollWidth <= editor.clientWidth;
  }), '手机尺寸下课程编辑表单不应横向溢出。');
  const previousTeacher = await evaluate(() => document.querySelector('#course-form').elements.teacher.value);
  assert.equal(previousTeacher, '测试教师');
  await fill({ name: editedName, teacher: '更新教师', day: 1, timeBlock: 'evening', evening: 12, arranged: true });
  await click('#save-course');
  await saved();
  await reload();
  assert(!(await visibleCourses()).includes(newName));
  await openCourse(editedName);
  assert.match(await text('#detail-time'), /星期二.*19:00–21:20/);
  assert.equal(await text('#detail-teacher'), '更新教师');
  assert.match(await text('#detail-class'), /人工安排/);

  await askToDelete(editedName);
  await click('#cancel-delete');
  assert(!(await isOpen('#course-delete')));
  await reload();
  assert((await visibleCourses()).includes(editedName));
  await askToDelete(editedName);
  await click('#confirm-delete');
  await waitFor(async () => !(await visibleCourses()).includes(editedName), '确认后应删除课程。');
  await reload();
  assert.equal((await visibleCourses()).length, 8);
  assert(!(await visibleCourses()).includes(editedName));

  await openCourse('机器学习');
  await click('#edit-course');
  await fill({ room: '本地修改教室' });
  await click('#save-course');
  await saved();
  await reload();
  await openCourse('机器学习');
  assert.equal(await text('#detail-room'), '本地修改教室');
  await askToDelete('机器学习');
  await click('#confirm-delete');
  await waitFor(async () => !(await visibleCourses()).includes('机器学习'), '确认后应删除预置课程。');
  await reload();
  assert.equal((await visibleCourses()).length, 7);
  assert(!(await visibleCourses()).includes('机器学习'));
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
}

const chrome = findChrome();
const entries = process.argv.length > 2 ? process.argv.slice(2) : ['index.html'];
for (const entry of entries) {
  const file = resolve(entry);
  assert(existsSync(file), `找不到课表文件 ${file}`);
  const url = pathToFileURL(file).href;
  await withChrome(chrome, protocol => checkCourseEditing(protocol, url));
  console.log(`已验证新增、编辑、删除、冲突检测与刷新恢复（${entry}）`);
}
