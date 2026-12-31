// Prototype only. Use the exact interaction model and fixtures under AWOS Home.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const source = resolve(root, '../../experiments/session-layout');
const target = resolve(root, 'apps/web/dist');
const read = (path) => readFile(path, 'utf8');
const base = await read(resolve(source, 'index.html'));
const css = await read(resolve(root, 'apps/web/src/prototype-session.css'));
const ui = await read(resolve(root, 'apps/web/src/prototype-session.js'));
const coast = await read(resolve(root, 'apps/web/src/prototype-coast.svg'));
const style = base.match(/<style>([\s\S]+?)<\/style>/);
const script = base.match(/<script>([\s\S]+?)<\/script>/);
if (!style || !script) throw Error('请核对 AWOS Home 的 session-layout 原型路径和入口。');
const html = base
  .replace(style[0], '<link rel="stylesheet" href="./studio.css">')
  .replace(script[0], '<script src="./studio.js"></script>')
  .replace('双会话试用', '会话工作台原型');
// The product host disallows inline styles. Apply calculated chart geometry via CSSOM.
const runtime = script[1]
  .replaceAll(' style="', ' data-geometry="')
  .replace('mini.hidden = !nodes.length;', 'applyGeometry(world); mini.hidden = !nodes.length;');
await mkdir(target, { recursive: true });
await writeFile(resolve(target, 'studio.css'), style[1] + '\n' + css);
const client = runtime + '\nconst coast = ' + JSON.stringify(coast) + ';\n' + ui;
await writeFile(resolve(target, 'studio.js'), client);
const portable = html
  .replace('<link rel="stylesheet" href="./studio.css">', () => '<style>' + style[1] + css + '</style>')
  .replace('<script src="./studio.js"></script>', () => '<script>' + client + '</script>');
await writeFile(resolve(target, 'AWOS-prototype.html'), portable);
await writeFile(resolve(target, 'index.html'), html);
console.log('AWOS prototype ·', source);
