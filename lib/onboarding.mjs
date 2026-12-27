// Personal start-guide marks. They are screen state, not work records, so they are
// deliberately left out of the audit log and its hash chain.
import * as backup from './backup.mjs';

backup.registerBackupTable?.('onboarding_marks', {
  columns: { org_id: 'text', user_id: 'text', item: 'text', done_at: 'text' },
  key: ['user_id', 'item'],
});

const items = ['preset_skipped', 'solo', 'backup_done', 'address_checked', 'profile_ok', 'shortcut_ok', 'report_seen', 'guide_hidden'];

export async function onboardingData({ all, org, user }) {
  const rows = await all('SELECT item FROM onboarding_marks WHERE org_id=? AND user_id=? ORDER BY item', org, user.id);
  return { marks: rows.map(r => r.item) };
}

export async function onboardingAction(b, ctx) {
  if (!['onboarding_mark', 'onboarding_unmark'].includes(b.action)) return null;
  const { q, db, org, m, user, now, fail, result } = ctx;
  if (!m || m.role === 'retired') fail(403, '기관 접근 권한이 없습니다.');
  if (!items.includes(b.item)) fail(400, '시작 안내 항목을 확인해 주세요.');
  if (b.action === 'onboarding_unmark') {
    if (b.item !== 'guide_hidden') fail(400, '시작 안내 항목을 확인해 주세요.');
    await db.batch([q('DELETE FROM onboarding_marks WHERE org_id=? AND user_id=? AND item=?', org, user.id, b.item)]);
  } else {
    await db.batch([q('INSERT OR IGNORE INTO onboarding_marks(org_id,user_id,item,done_at) VALUES(?,?,?,?)', org, user.id, b.item, now())]);
  }
  return result({ ok: true });
}
