// 설치 없이 열리는 체험판. 업무 화면(public/office)과 업무 규칙(lib)을 그대로 복사한다.
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url), out = new URL('demo-dist/', root);
await rm(out, { recursive: true, force: true });
await mkdir(new URL('lib/', out), { recursive: true });
for (const dir of ['office', 'demo', 'brand']) await cp(new URL(`public/${dir}/`, root), new URL(`${dir}/`, out), { recursive: true });
for (const f of await readdir(new URL('lib/', root))) if (f.endsWith('.mjs')) await cp(new URL('lib/' + f, root), new URL('lib/' + f, out));
await cp(new URL('install-windows.cmd', root), new URL('install-windows.cmd', out));
await mkdir(new URL('drizzle/', out));
const files = (await readdir(new URL('drizzle/', root))).filter(f => /^\d{4}_.+\.sql$/.test(f)).sort();
for (const f of files) await cp(new URL('drizzle/' + f, root), new URL('drizzle/' + f, out));
await writeFile(new URL('drizzle/files.json', out), JSON.stringify(files));
const page = (await readFile(new URL('office/index.html', out), 'utf8'))
  .replace('<title>', '<title>체험판 · ')
  .replace('<script src="', '<script src="/demo/boot.js"></script><script src="');
if (!page.includes('/demo/boot.js')) throw new Error('체험판 시작 스크립트를 넣지 못했습니다.');
for (const target of ['index.html', 'demo/index.html', 'office/index.html'])
  await writeFile(new URL(target, out), page.replace('<head>', '<head><base href="/office/">').replace('href="#main"', 'href="/office/index.html#main"'));
console.log(`체험판을 만들었습니다: 마이그레이션 ${files.length}개, 기관 서버와 연결되지 않습니다.`);
