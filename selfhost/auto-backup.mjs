// 하루 한 번 스스로 만드는 전체 백업. 따로 등록할 것 없이 서버가 켜져 있으면 동작한다.
// 검사하는 동안 화면이 멈추지 않도록 별도 프로세스(cli.mjs backup)에서 만든다.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { migrationFiles } from './database.mjs';

const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
const keepDaily = 14, keepUpdates = 3;
const daily = /^auto-\d{4}-\d\d-\d\d\.sqlite$/, update = /^before-update-\d{4}-\d\d-\d\d-\d{6}\.sqlite$/;
const koreaTime = () => new Date(Date.now() + 32400000).toISOString();

export const backupFolder = (path, env = process.env) => resolve(env.WELFARE_BACKUP_DIR || join(dirname(path), 'backups'));
const list = (folder, pattern) => { try { return readdirSync(folder).filter(x => pattern.test(x)).sort(); } catch { return []; } };
const run = (path, file) => new Promise((done, failed) => execFile(process.execPath, [cli, 'backup', file],
  { env: { ...process.env, WELFARE_DB: path }, windowsHide: true }, (error, _, stderr) => error ? failed(new Error(stderr.trim() || error.message)) : done()));
// 새 백업이 성공한 뒤에만 오래된 것을 지운다. 사람이 만든 파일은 이름이 달라 건드리지 않는다.
// 지우지 못해도 새 백업은 이미 있으므로 실패로 보지 않는다. 다음 날 다시 지운다.
const drop = (folder, name) => { try { rmSync(join(folder, name), { recursive: true, force: true }); } catch (cause) { console.error('오래된 백업을 지우지 못했습니다:', cause.message); } };
const prune = (folder, pattern, keep) => { for (const x of list(folder, pattern).slice(0, -keep)) drop(folder, x); };
// 백업하던 중에 꺼지면 임시 폴더가 남는다. 한 시간이 지난 것만 지운다.
const sweep = folder => { for (const x of list(folder, /^\.bokjion-recovery-/)) if (Date.now() - statSync(join(folder, x)).mtimeMs > 3600_000) drop(folder, x); };

// 새 버전이 자료 구조를 바꾸기 전에 한 벌 남긴다. 바꿀 것이 없으면 아무 일도 하지 않는다.
export async function backupBeforeUpdate(path, folder) {
  if (!existsSync(path) || !statSync(path).size) return null;
  // 읽기 전용으로 열면 저장 중 정전으로 남은 되돌리기 파일을 처리하지 못해 서버가 켜지지 않는다.
  const sqlite = new DatabaseSync(path, { timeout: 5000 });
  let applied;
  try {
    if (!sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE name='selfhost_migrations'").get()) return null;
    applied = new Set(sqlite.prepare('SELECT name FROM selfhost_migrations').all().map(x => x.name));
  } finally { sqlite.close(); }
  if (!applied.size || migrationFiles().every(([name]) => applied.has(name))) return null;
  // 구조 변경에 실패해 되풀이해 켜질 때 같은 내용으로 예전 백업을 밀어내지 않는다.
  const last = list(folder, update).at(-1);
  if (last && statSync(join(folder, last)).mtimeMs >= statSync(path).mtimeMs) return null;
  const file = join(folder, `before-update-${koreaTime().slice(0, 10)}-${koreaTime().slice(11, 19).replaceAll(':', '')}.sqlite`);
  await run(path, file);
  prune(folder, update, keepUpdates);
  return file;
}

// ready(): 계정이 생겨 지킬 자료가 있는가.
export function dailyBackup({ path, folder, ready, everyMs = 10 * 60_000 }) {
  let error = '', busy = null;
  const make = async () => {
    const name = `auto-${koreaTime().slice(0, 10)}.sqlite`;
    if (!ready() || list(folder, daily).includes(name)) return;
    try {
      sweep(folder);
      await run(path, join(folder, name));
      prune(folder, daily, keepDaily);
      error = '';
    } catch (cause) {
      error = '백업을 만들지 못했습니다. 디스크 공간과 폴더 권한을 확인해 주세요.';
      console.error('자동 백업 실패:', cause.message);
    }
  };
  const tick = () => busy ??= make().finally(() => { busy = null; });
  const timer = setInterval(tick, everyMs);
  timer.unref();
  return {
    tick,
    stop: () => clearInterval(timer),
    status: () => { const files = list(folder, daily); return { last: files.at(-1)?.slice(5, 15) ?? null, count: files.length, folder, error }; },
  };
}
