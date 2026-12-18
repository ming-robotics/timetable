import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const source=await readFile('sw.js','utf8');
const files=['index.html','icon-192.png','icon-512.png',...[...(await readFile('index.html','utf8')).matchAll(/(?:src|href)="([^"]+\.(?:js|css|webmanifest))"/g)].map(m=>m[1])];
const template=source.replace(/const cacheName[^]*?const files = [^]*?\];/,'/* generated */');
const hash=createHash('sha256').update(template);
for(const file of files)hash.update(file).update(await readFile(file));
const version=hash.digest('hex').slice(0,16);
const output=template.replace('/* generated */',"const cacheName = prefix + '"+version+"';\nconst files = "+JSON.stringify(files,null,2)+";");
if(process.argv.includes('--check')){
  if(output!==source)throw Error('请运行 node scripts/cache.mjs 更新缓存清单');
}else await writeFile('sw.js',output);
