const backupLabels = {
  members: '직원', invitations: '초대', invitation_departments: '초대 부서 배정', documents: '전자결재 문서', audit: '활동 기록',
  projects: '사업', budget_lines: '예산 항목', budget_changes: '예산 변경',
  expenses: '지출 품의·집행', metrics: '성과지표', hr_requests: '근태 신청', attendance: '출퇴근',
  resolutions: '회계 결의서', journal: '분개 기록', leave_allocations: '연차 부여',
  attendance_corrections: '출퇴근 정정', overtime_modes: '월별 초과근무 처리 방식',
  departments: '부서', member_departments: '직원 부서 배정', approval_templates: '결재 양식',
  hr_month_closures: '근태 월 마감', metric_reviews: '성과 검토 기록', document_registrations: '문서번호 등록대장',
  document_shares: '참조·공람', audit_chain: '활동 기록 확인값', document_metric_links: '문서와 실적 연결',
  org_settings: '기관 설정', member_titles: '직위', onboarding_marks: '시작 안내 표시', approval_delegations: '대결자 지정', member_hires: '입사일', work_rosters: '근무표',
  ledger_openings: '전년도 이월금', income_budgets: '세입 예산', member_stamps: '직원 도장', leave_notices: '연차 촉진 기록', calendar_events: '공용 일정', received_letters: '받은 공문', sent_letters: '공문 보낸 기록', announcements: '공지', announcement_reads: '공지 읽음 기록', leave_details: '휴가 종류', leave_cancellations: '휴가 취소',
  bank_accounts: '통장', bank_openings: '통장 이월금', entry_banks: '거래별 통장', bank_transfers: '통장 간 이체', parties: '거래처', account_charts: '결산서 과목표', account_codes: '결산서 과목 짝', fund_classes: '결산서 재원 칸', account_closures: '회계 월 마감', approval_lines: '저장한 결재선', document_cooperators: '협조자', pay_rates: '4대보험 요율', pay_profiles: '직원별 급여 기준', pay_months: '월별 급여', pay_slips: '급여명세서',
};
// 이 표들이 생기기 전에 받은 백업에는 없을 수 있다. lib/backup.mjs와 같은 목록이다.
const optionalBackupTables = ['document_registrations','hr_month_closures','invitation_departments','document_shares','audit_chain','document_metric_links','org_settings','member_titles','onboarding_marks','approval_delegations','member_hires','work_rosters','ledger_openings','income_budgets','member_stamps','leave_notices','calendar_events','leave_details','leave_cancellations','received_letters','sent_letters','announcements','announcement_reads','bank_accounts','bank_openings','entry_banks','bank_transfers','parties','account_charts','account_codes','fund_classes','account_closures','approval_lines','document_cooperators','pay_rates','pay_profiles','pay_months','pay_slips'];

function renderBackup(box) {
  box.innerHTML = migrationSection() + serverBackupPanel() + `
    <section class="panel">
      <h2>기관 백업</h2>
      <p class="notice">백업 파일에는 직원 이름·이메일, 결재 본문, 근태 기록 등 개인정보가 포함될 수 있습니다. 지정된 저장소에 암호화해 보관하고, 접근 권한을 제한하세요.</p>
      <p>현재 기관의 업무 데이터를 JSON 파일로 다운로드합니다. 기관 관리자만 사용할 수 있습니다. 결재를 요청한 문서의 첨부파일의 목록만 포함되며, 아래 별도 원본 보관 기능으로 파일 내용을 내려받을 수 있습니다. 개인 임시저장 문서와 첨부파일은 포함하지 않습니다.</p>
      <form data-action="backup_export">
        <button class="primary" type="submit">기관 백업 다운로드</button>
      </form>
    </section>
    <section class="panel" data-attachment-archive>
      <h2>상신 문서 첨부 원본 보관</h2>
      <p>원본 파일과 문서 연결정보를 한 번에 5개, 4MB까지 ZIP 파일에 보관합니다. 작성 중인 개인 임시 문서는 제외합니다. 기관 백업 JSON과 함께 보관하세요. 내려받은 파일에는 민감한 정보가 포함될 수 있습니다.</p>
      <button type="button" data-archive-next>첨부 원본 다운로드</button>
      <button type="button" data-archive-reset>처음부터</button>
      <p data-archive-msg class="muted" aria-live="polite"></p>
    </section>
    <section class="panel">
      <h2>백업 파일 검사</h2>
      <p>파일 형식과 현재 기관 일치 여부, 항목별 건수를 확인합니다. 서버에는 형식⁠·⁠기관 ID⁠·⁠내보낸 시각⁠·⁠건수만 전송됩니다. 검사해도 서버 자료는 바뀌지 않습니다. 이 파일은 보관과 확인에 씁니다. 자료를 통째로 되살릴 때는 서버가 날마다 만드는 자동 백업 파일을 쓰며, 방법은 설치 안내의 "전체 백업 및 신규 경로 복구"에 있습니다.</p>
      <form data-action="backup_preview">
        <label>백업 JSON 파일<input type="file" name="backupFile" accept=".json,application/json" required></label>
        <button type="submit">가져오기 미리보기</button>
        <div data-backup-preview aria-live="polite"></div>
      </form>
    </section>`;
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
    if(optionalBackupTables.includes(name)&&rows===undefined)continue;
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
  link.download = '복지온_기관백업_' + new Date(Date.parse(manifest.exportedAt) + 32400000).toISOString().slice(0, 16).replace(/[^0-9]/g, '') + '.json';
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
    const names = Object.keys(backupLabels).filter(name=>!optionalBackupTables.includes(name)||Object.hasOwn(manifest.tables,name));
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

const archivePages=new WeakMap();
document.addEventListener('click',async e=>{
 const button=e.target.closest('button[data-archive-next],button[data-archive-reset]');
 if(!button||busy||data.role!=='admin')return;
 const panel=button.closest('[data-attachment-archive]'),msg=panel.querySelector('[data-archive-msg]'),next=panel.querySelector('[data-archive-next]');
 if(button.hasAttribute('data-archive-reset')){archivePages.delete(panel);next.disabled=false;next.textContent='첨부 원본 다운로드';msg.textContent='첫 묶음부터 다시 시작합니다.';return}
 const state=archivePages.get(panel)||{cursor:'',page:0,count:0};const activeOrg=org;
 busy=true;next.disabled=true;
 try{
  const r=await api({action:'backup_attachment_page',cursor:state.cursor});
  if(org!==activeOrg||!panel.isConnected)return;
  if(r.files.length){
    const blob=new Blob([archiveZip(r)],{type:'application/zip'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='복지온_첨부원본_'+r.exportedAt.replace(/[^0-9]/g,'')+'_'+String(state.page+1).padStart(3,'0')+'.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    archivePages.set(panel,{cursor:r.nextCursor,page:state.page+1,count:state.count+r.files.length});
  }
  msg.textContent='이번 묶음 '+r.files.length+'개 · 누적 '+(state.count+r.files.length)+'개 다운로드 요청. '+(r.hasMore?'다음 묶음을 다운로드하세요.':'마지막 묶음입니다. 저장 파일을 확인해 주세요.');
  next.disabled=!r.hasMore;next.textContent=r.hasMore?'다음 5개 다운로드':'첨부 원본 다운로드';
 }catch(err){msg.textContent=err.message;next.disabled=false}finally{busy=false}
});

// ZIP store (no compression): bounded batches, original bytes and index JSON.
function archiveZip(page){
 const encode=new TextEncoder(),entries=[],crc32=bytes=>{let crc=0xffffffff;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (crc^0xffffffff)>>>0};
 const manifest={...page,files:page.files.map(({content,...file},i)=>{const path='files/'+String(i+1).padStart(2,'0')+'_'+file.filename.replace(/[\\/\x00-\x1f]/g,'_');const bytes=Uint8Array.from(atob(content),c=>c.charCodeAt(0));if(bytes.length!==file.size)throw Error('첨부파일 크기가 일치하지 않습니다.');entries.push({path,bytes});return {...file,path}})};
 entries.push({path:'manifest.json',bytes:encode.encode(JSON.stringify(manifest,null,2))});
 const chunks=[],central=[];let offset=0,csize=0;
 for(const entry of entries){
  const name=encode.encode(entry.path),bytes=entry.bytes,crc=crc32(bytes);
  const header=new Uint8Array(30+name.length),h=new DataView(header.buffer);
  h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x800,true);h.setUint16(12,0x21,true);h.setUint32(14,crc,true);h.setUint32(18,bytes.length,true);h.setUint32(22,bytes.length,true);h.setUint16(26,name.length,true);header.set(name,30);
  const cd=new Uint8Array(46+name.length),d=new DataView(cd.buffer);d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);d.setUint16(14,0x21,true);d.setUint32(16,crc,true);d.setUint32(20,bytes.length,true);d.setUint32(24,bytes.length,true);d.setUint16(28,name.length,true);d.setUint32(42,offset,true);cd.set(name,46);
  chunks.push(header,bytes);central.push(cd);offset+=header.length+bytes.length;csize+=cd.length;
 }
 const eocd=new Uint8Array(22),e=new DataView(eocd.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,entries.length,true);e.setUint16(10,entries.length,true);e.setUint32(12,csize,true);e.setUint32(16,offset,true);
 const result=new Uint8Array(offset+csize+22);let pos=0;for(const part of [...chunks,...central,eocd]){result.set(part,pos);pos+=part.length}return result;
}
