# 江西师范大学研究生课程表

保留整个项目目录，双击根目录的 `index.html` 即可在浏览器中离线查看、编辑和打印课表。页面运行期间无网络请求。需要单独分享网页时，可以使用构建生成的 `dist/index.html`。

## 在网页上编辑课程

- 点击右上角的「新增课程」填写名称、星期、节次和起止周。教师、班级和地点可以留空。
- 点击任意课程卡片，在详情里选择「编辑课程」或「删除课程」。删除需要确认。
- 如果两门课的星期、节次和开课周次同时重叠，保存时会提示冲突。同一时段在不同周次可以安排不同课程。「全部周次」会显示对应的课程和周次。
- 改动保存在当前浏览器的本地存储中，同一个网页入口刷新或重新打开后会继续使用。切换浏览器、配置文件或文件路径时，可能会看到各自的课表。清除浏览器本地数据会移除保存的改动。
- 单文件构建包含项目里的原始课表。网页编辑记录仍保存在编辑时所用的浏览器和网页入口里。页面上的「原课表学分」取自原始资料。

## 测试和构建

在项目根目录使用 Node.js 22 或更新版本执行以下命令。测试和构建只使用 Node.js 自带的功能。

```sh
node --test
node scripts/build.mjs
```

构建结果为独立的 `dist/index.html`。`dist/` 由 Git 忽略。

可以用 Chrome、Edge 或 Chromium 对两个入口运行浏览器回归检查。脚本使用临时浏览器配置，检查新增、修改、删除、冲突校验和刷新恢复。浏览器安装在自定义位置时，将 `CHROME_PATH` 设为其可执行文件路径。

```sh
node scripts/check-browser.mjs index.html dist/index.html
```

## 维护课表

- [`src/data/schedule.js`](src/data/schedule.js) 集中存放原始课程、节次时间、原始学分和学期设置。课程 `id` 要唯一，同一门原始课程调整时间时应保留其 ID。`day` 从 0 开始，对应 `weekdays` 的位置。`start` 和 `end` 是从 1 开始的节次，`firstWeek` 和 `lastWeek` 是从 1 开始的教学周，两种范围均包含首尾。
- [`src/schedule-model.js`](src/schedule-model.js) 处理周次筛选、时间计算及冲突校验。[`src/course-store.js`](src/course-store.js) 使用 `jxnu-timetable:courses` 保存带版本的修改和删除记录，并将其合并到原始课程。更改数据格式时，应添加兼容或迁移逻辑及相应测试。
- [`index.html`](index.html) 提供页面结构，[`src/styles/schedule.css`](src/styles/schedule.css) 定义桌面、手机和打印样式，[`src/app.js`](src/app.js) 渲染课表，[`src/course-editor.js`](src/course-editor.js) 管理编辑和删除弹窗。新增样式表或脚本时，应按依赖顺序加入网页和 [`scripts/build.mjs`](scripts/build.mjs) 的资源清单。
- 更新排课时，按新资料同步更新 `test/` 中的课程和节次预期。修改后运行测试并重新构建，核对桌面与手机上的课程位置、开课首尾周、编辑后的刷新恢复和打印预览。

## 图片中的安排

原课表第五列的表头被选课标签遮挡，按前四列的顺序将这一列录为星期五。晚间沿用节次说明图中的两个组合时段，第 10–11 节为 19:00–20:30，第 10–12 节为 19:00–21:20。
