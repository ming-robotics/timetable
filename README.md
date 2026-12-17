# 江西师范大学研究生课程表

保留整个项目目录，双击根目录的 `index.html` 即可在浏览器中离线查看、按周筛选和打印课表。页面运行期间无网络请求。需要单独分享网页时，可以使用构建生成的 `dist/index.html`。

## 测试和构建

在项目根目录使用 Node.js 22 或更新版本执行以下命令。测试和构建只使用 Node.js 自带的功能。

```sh
node --test
node scripts/build.mjs
```

构建结果为独立的 `dist/index.html`。`dist/` 由 Git 忽略。

## 维护课表

- [`src/data/schedule.js`](src/data/schedule.js) 集中存放课程、节次时间、已选学分和学期设置。`day` 从 0 开始，对应 `weekdays` 的位置。`start` 和 `end` 是从 1 开始的节次，`firstWeek` 和 `lastWeek` 是从 1 开始的教学周，两种范围均包含首尾。
- [`index.html`](index.html) 提供页面结构，[`src/styles/schedule.css`](src/styles/schedule.css) 定义桌面、手机和打印样式，[`src/app.js`](src/app.js) 负责页面渲染和交互。[`src/schedule-model.js`](src/schedule-model.js) 处理筛选和节次计算，[`test/schedule.test.mjs`](test/schedule.test.mjs) 覆盖课表逻辑，[`scripts/build.mjs`](scripts/build.mjs) 生成单文件版。
- 更换学期或更新排课时，按新课表同步更新测试中对应的课程和节次预期。新增页面样式表或脚本时，将它们按依赖顺序加入 `index.html`，并同步更新构建脚本的资源清单。
- 修改后运行测试并重新构建，打开根目录和 `dist/` 中的网页，核对课程位置、开课首尾周的筛选结果，以及打印预览。

## 图片中的安排

原课表第五列的表头被选课标签遮挡，按前四列的顺序将这一列录为星期五。晚间沿用节次说明图中的两个组合时段，第 10–11 节为 19:00–20:30，第 10–12 节为 19:00–21:20。
