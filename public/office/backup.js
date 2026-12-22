const backupLabels = {
  members: '직원', invitations: '초대', documents: '전자결재 문서', audit: '활동 기록',
  projects: '사업', budget_lines: '예산 항목', budget_changes: '예산 변경',
  expenses: '지출 품의·집행', metrics: '성과지표', hr_requests: '근태 신청', attendance: '출퇴근',
  resolutions: '회계 결의서', journal: '분개 기록', leave_allocations: '연차 부여',
  attendance_corrections: '출퇴근 정정', overtime_modes: '월별 초과근무 처리 방식',
  departments: '부서', member_departments: '직원 부서 배정', approval_templates: '결재 양식',
  metric_reviews: '성과 검토 기록', document_registrations: '문서번호 등록대장',
};

function renderBackup(box) {
  box.innerHTML = `
    <section class="panel">
      <h2>기관 백업</h2>
      <p class="notice">백업 파일에는 직원 이름·이메일, 결재 본문, 근태 기록 등 개인정보가 포함될 수 있습니다. 지정된 저장소에 암호화해 보관하고, 접근 권한을 제한하세요.</p>
      <p>현재 기관의 업무 데이터를 JSON 파일로 다운로드합니다. 기관 관리자만 사용할 수 있습니다. 상신된 첨부파일의 목록만 포함되며, 실제 파일은 문서에서 별도로 다운로드해 보관해야 합니다. 개인 임시저장 문서와 첨부파일은 포함하지 않습니다.</p>
      <form data-action="backup_export">
        <button class="primary" type="submit">기관 백업 다운로드</button>
      </form>
    </section>
    <section class="panel">
      <h2>백업 파일 검사</h2>
      <p>파일 형식과 현재 기관 일치 여부, 항목별 건수를 확인합니다. 서버에는 형식·기관 ID·내보낸 시각·건수만 전송됩니다. 검사로 서버 데이터가 변경되지는 않으며 복원은 지원하지 않습니다.</p>
      <form data-action="backup_preview">
        <label>백업 JSON 파일<input type="file" name="backupFile" accept=".json,application/json" required></label>
        <button type="submit">가져오기 미리보기</button>
        <div data-backup-preview aria-live="polite"></div>
      </form>
    </section>
    <section class="panel">
      <h2>기존 ERP 자료 이관</h2>
      <ol>
        <li>원본 ERP에서 회계연도별 사업 목록과 본예산 자료를 추출하고, 원본과 회계 근거 자료를 별도로 보관하세요.</li>
        <li>아래 이관 메뉴에서 같은 회계연도의 사업 목록을 먼저 등록하세요. 예산 항목별로 사업코드, 과목, 재원, 본예산(원)을 대응시키세요.</li>
        <li>예산·지출의 ‘기존 예산 일괄 가져오기’에서 양식을 내려받고, 신규 본예산을 최대 50행씩 미리보기한 뒤 등록하세요.</li>
        <li>등록 후 사업·과목·재원별 건수와 금액을 원본 장부와 대조하세요. 증감 이력, 기존 지출·결재, 근태의 과거 기록은 원본에서 별도 보관하세요. 월별 목표·실적은 아래 이관 메뉴를 사용하세요.</li>
      </ol>
    </section>`+migrationSection();
  const fileInput = box.querySelector('[name="backupFile"]');
  const preview = box.querySelector('[data-backup-preview]');
  fileInput.addEventListener('change', () => { preview.textContent = ''; });
}

function backupRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function backupRowMatches(row, columns) {
  return backupRecord(row) && Object.keys(row).length === Object.keys(columns).length
    && Object.entries(columns).every(([key, type]) => {
      if (!Object.hasOwn(row, key)) return false;
      const value = row[key];
      if (type === 'integer') return Number.isSafeInteger(value);
      return typeof value === 'string' || (type === 'text?' && value === null);
    });
}

function backupInspectRows(manifest, schema) {
  if (!backupRowMatches(manifest.organization, schema.organization)) {
    throw new Error('기관 정보의 필드 형식이 일치하지 않습니다.');
  }
  for (const [name, columns] of Object.entries(schema.tables)) {
    const rows = manifest.tables[name];
    if(name==='document_registrations'&&rows===undefined)continue;
    const invalid = rows.findIndex(row => !backupRowMatches(row, columns) || row.org_id !== manifest.organization.id);
    if (invalid !== -1) {
      throw new Error((backupLabels[name] || name) + ' ' + (invalid + 1) + '번째 행의 필드 또는 기관 ID를 확인해 주세요.');
    }
  }
}

function backupDownload(manifest) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(manifest, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '복지온_기관백업_' + manifest.exportedAt.replace(/[^0-9]/g, '') + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function backupRun(actionName, form) {
  const activeOrg = org;
  const button = form.querySelector('button');
  const preview = form.querySelector('[data-backup-preview]');
  const fileInput = form.elements.backupFile;
  if (button.disabled) return;
  button.disabled = true;
  if (fileInput) fileInput.disabled = true;
  if (preview) preview.textContent = '파일을 검사하고 있습니다.';
  say(actionName === 'backup_export' ? '백업을 준비하고 있습니다.' : '백업 정보를 검사하고 있습니다.');
  try {
    if (actionName === 'backup_export') {
      const manifest = await api({ action: actionName });
      if (activeOrg !== org || !form.isConnected) return;
      backupDownload(manifest);
      say('백업 다운로드를 요청했습니다. 저장 위치를 확인해 주세요.');
      return;
    }

    const file = fileInput.files[0];
    if (!file) throw new Error('백업 JSON 파일을 선택해 주세요.');
    let manifest;
    try {
      manifest = JSON.parse(await file.text());
    } catch {
      throw new Error('JSON 파일을 읽을 수 없습니다.');
    }
    if (!backupRecord(manifest) || !backupRecord(manifest.organization) || !backupRecord(manifest.tables)
      || !backupRecord(manifest.counts)) {
      throw new Error('백업 파일의 기본 구조가 올바르지 않습니다.');
    }
    if (manifest.format !== 'bokjion-office-backup' || manifest.formatVersion !== 1
      || typeof manifest.exportedAt !== 'string' || manifest.exportedAt.length !== 24) {
      throw new Error('지원하는 백업 형식, 버전 또는 내보낸 시각을 확인해 주세요.');
    }
    if (manifest.organization.id !== activeOrg) {
      throw new Error('현재 업무공간과 백업 파일의 기관이 일치하지 않습니다.');
    }
    const names = Object.keys(backupLabels).filter(name=>name!=='document_registrations'||Object.hasOwn(manifest.tables,name));
    if (Object.keys(manifest.tables).length !== names.length || Object.keys(manifest.counts).length !== names.length
      || names.some(name => !Object.hasOwn(manifest.tables, name) || !Object.hasOwn(manifest.counts, name)
        || !Array.isArray(manifest.tables[name]) || manifest.counts[name] !== manifest.tables[name].length)) {
      throw new Error('백업 파일의 항목 목록 또는 건수가 일치하지 않습니다.');
    }
    if (activeOrg !== org || !form.isConnected) return;
    const response = await api({
      action: actionName,
      format: manifest.format,
      formatVersion: manifest.formatVersion,
      exportedAt: manifest.exportedAt,
      organizationId: manifest.organization.id,
      counts: manifest.counts,
    });
    if (activeOrg !== org || !form.isConnected) return;
    backupInspectRows(manifest, response.schema);
    preview.innerHTML = '<p>' + esc(response.organization.name) + ' · ' + esc(date(manifest.exportedAt))
      + ' 내보내기 · 형식 버전 ' + manifest.formatVersion + '</p>'
      + table(['항목', '백업 파일 건수'], names.map(name => [backupLabels[name], response.counts[name]]))
      + '<p>파일 구조와 기관 ID가 일치합니다. 현재 업무 데이터에는 변경 사항이 없습니다.</p>';
    say('백업 파일 검사를 마쳤습니다.');
  } catch (error) {
    if (activeOrg !== org || !form.isConnected) return;
    if (preview) preview.textContent = error.message;
    say(error.message);
  } finally {
    button.disabled = false;
    if (fileInput) fileInput.disabled = false;
  }
}

function backupSubmit(b, form) {
  if (b.action !== 'backup_export' && b.action !== 'backup_preview') return false;
  if (data.role === 'admin') void backupRun(b.action, form);
  return true;
}
