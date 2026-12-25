// 직원별 도장 그림. 본인만 넣는다. 바꿔도 예전 줄을 지우지 않아, 이미 처리한 문서에는 그때 쓰던 도장이 그대로 찍힌다.
import { registerBackupTable } from './backup.mjs';
import { normalizeImage } from './org-settings.mjs';

registerBackupTable('member_stamps', { columns: { org_id: 'text', user_id: 'text', created_at: 'text', image: 'text' }, key: ['user_id', 'created_at'] });

export async function stampData({ one, org, user }) {
  const row = await one('SELECT image FROM member_stamps WHERE org_id=? AND user_id=? ORDER BY created_at DESC LIMIT 1', org, user.id);
  return { myStamp: row?.image ?? '' };
}

// 이 문서에 도장이 찍힐 사람과 찍은 때. 그때 쓰던 도장만 돌려준다. 그림은 문서를 볼 수 있는 사람에게만 간다.
export async function documentStamps({ all, org }, d) {
  const at = new Map([[d.author_id, d.history.find(h => h.action === '문서 상신')?.created_at ?? d.created_at]]);
  for (const h of d.history) if (/^(결재|대결|전결) 승인$/.test(h.action)) at.set(h.actor_id, h.created_at);
  const rows = await all(`SELECT s.user_id,s.image FROM json_each(?) AS w JOIN member_stamps s ON s.org_id=? AND s.user_id=json_extract(w.value,'$[0]')
    AND s.created_at=(SELECT max(created_at) FROM member_stamps x WHERE x.org_id=s.org_id AND x.user_id=s.user_id AND x.created_at<=json_extract(w.value,'$[1]'))
    WHERE s.image<>''`, JSON.stringify([...at]), org);
  return Object.fromEntries(rows.map(x => [x.user_id, x.image]));
}

export async function stampAction(b, { q, db, org, user, now, uuid, fail, result }) {
  if (b.action !== 'stamp_save') return null;
  const image = normalizeImage('stamp', b.image, fail) ?? '', time = now();
  await db.batch([
    q('INSERT OR REPLACE INTO member_stamps(org_id,user_id,created_at,image) VALUES(?,?,?,?)', org, user.id, time, image),
    q("INSERT INTO audit(id,org_id,actor_id,document_id,action,detail,created_at) VALUES(?,?,?,NULL,?,'',?)", uuid(), org, user.id, image ? '내 도장 저장' : '내 도장 빼기', time),
  ]);
  return result({ ok: true });
}
