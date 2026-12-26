// 백업 형식과 실제 표를 대조한다. 비어 있을 수 있는 칸을 형식이 모르면 방금 받은 백업이 검사에서 떨어진다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backupTables } from '../lib/backup.mjs';
import '../lib/office.mjs';
import { openDatabase } from '../selfhost/database.mjs';

test('every backup column exists and knows whether it may be empty', () => {
  const sqlite = openDatabase(':memory:'), wrong = [];
  try {
    for (const [name, { columns }] of Object.entries(backupTables)) {
      const real = new Map(sqlite.prepare(`PRAGMA table_info(${name})`).all().map(x => [x.name, x]));
      for (const [key, type] of Object.entries(columns)) {
        const at = real.get(key);
        if (!at) wrong.push(`${name}.${key} 없음`);
        else if (!at.notnull && !at.pk && !type.endsWith('?')) wrong.push(`${name}.${key} 빈 값 가능`);
      }
      for (const key of real.keys()) if (!Object.hasOwn(columns, key)) wrong.push(`${name}.${key} 백업에 빠짐`);
    }
  } finally { sqlite.close(); }
  assert.deepEqual(wrong, []);
});
