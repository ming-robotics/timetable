import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
const assets = [
  { type: 'style', path: 'src/styles/schedule.css' },
  { type: 'script', path: 'src/data/schedule.js' },
  { type: 'script', path: 'src/schedule-model.js' },
  { type: 'script', path: 'src/semester-model.js' },
  { type: 'script', path: 'src/course-backup.js' },
  { type: 'script', path: 'src/course-store.js' },
  { type: 'script', path: 'src/calendar-export.js' },
  { type: 'script', path: 'src/download-file.js' },
  { type: 'script', path: 'src/course-editor.js' },
  { type: 'script', path: 'src/backup-dialog.js' },
  { type: 'script', path: 'src/semester-dialog.js' },
  { type: 'script', path: 'src/app.js' },
];

function inlineAsset(html, { type, path }, source) {
  const references = type === 'style'
    ? [`<link rel="stylesheet" href="${path}">`]
    : [`<script src="${path}" defer></script>`, `<script defer src="${path}"></script>`];
  const reference = references.find(tag => html.includes(tag));
  if (!reference) throw new Error(`index.html 中缺少 ${path} 对应的构建入口。`);

  const endTag = new RegExp(`</${type}(?=[\\s/>])`, 'i');
  if (endTag.test(source)) throw new Error(`${path} 含有 HTML 结束标签，无法安全内联。`);

  return html.replace(reference, () => `<${type}>\n${source.trimEnd()}\n</${type}>`);
}

const read = path => readFile(new URL(path, root), 'utf8');
const [template, ...sources] = await Promise.all([
  read('index.html'),
  ...assets.map(asset => read(asset.path)),
]);
const html = assets.reduce((document, asset, index) => inlineAsset(document, asset, sources[index]), template);

await mkdir(dist, { recursive: true });
const temporary = new URL(`.${randomUUID()}.html`, dist);
try {
  await writeFile(temporary, html, { encoding: 'utf8', flag: 'wx' });
  await rename(temporary, new URL('index.html', dist));
} finally {
  await rm(temporary, { force: true });
}
console.log('已生成离线文件 dist/index.html');
