/* CSV/TSV institution data import. Every upload is previewed on the server before commit. */
const migrationPreviews=new WeakMap();
const migrationHeaders={
 projects:['사업코드','사업명','담당자ID'],
 metrics:['사업코드','성과지표','단위',...Array.from({length:12},(_,i)=>(i+1)+'월목표'),...Array.from({length:12},(_,i)=>(i+1)+'월실적')]
};
function migrationSection(){
 return '<section class="panel"><h2>기존 ERP 사업·실적 이관</h2><p class="muted">기존 시스템에서 내려받은 엑셀을 CSV로 저장하거나 셀 범위를 복사해 붙여넣으세요. 한 번에 50행까지 신규 등록합니다. 중복 항목이 있으면 전체 등록이 중단됩니다.</p><form data-action="migration_preview" class="workform"><div class="form-grid"><label>자료 유형<select name="type"><option value="projects">사업 목록</option><option value="metrics">월별 목표·실적</option></select></label><label>회계연도<input type="number" name="year" min="2000" max="2100" value="'+new Date().getFullYear()+'" required></label></div><label data-migration-owner>기본 사업 담당자<select name="ownerId">'+data.members.map(m=>'<option value="'+esc(m.user_id)+'" '+(m.user_id===data.user.id?'selected':'')+'>'+esc(m.name)+' · '+roles[m.role]+'</option>').join('')+'</select></label><details><summary>담당자 ID 확인</summary>'+table(['이름','담당자 ID'],data.members.map(m=>[esc(m.name),esc(m.user_id)]))+'</details><div class="actions"><button type="button" data-migration-template>입력 양식 다운로드</button></div><label>CSV/TSV 파일<input type="file" name="migrationFile" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"></label><label>또는 엑셀 셀 복사 후 붙여넣기<textarea name="migrationText" rows="6" placeholder="양식의 첫 줄(열 이름)을 포함해 붙여넣으세요."></textarea></label><p class="muted" data-migration-hint>사업코드, 사업명은 필수입니다. 담당자ID를 비우면 선택한 기본 담당자가 배정됩니다.</p><div class="actions"><button class="primary" type="submit">미리보기 및 중복 검사</button><button type="button" data-migration-commit disabled>검증한 자료 등록</button></div><div data-migration-result aria-live="polite"></div></form></section>'
}
function parseMigrationRows(input,type,owner){
 const parsed=migCsv(String(input).replace(/^\uFEFF/,'')).filter(r=>r.some(x=>String(x).trim()));
 if(parsed.length<2||parsed.length>51)throw Error('제목 행과 1~50개 자료 행을 입력해 주세요.');
 const head=parsed.shift().map(v=>v.trim().replace(/\s+/g,''));
 if(new Set(head).size!==head.length)throw Error('열 이름에 중복이 있습니다.');
 const expected=migrationHeaders[type];if(!expected)throw Error('자료 유형을 확인해 주세요.');
 const indices=expected.map(k=>head.indexOf(k));
 if(indices.some((n,i)=>n<0&&!(type==='projects'&&i===2)))throw Error('입력 양식의 열 이름을 확인해 주세요: '+expected.join(', '));
 const cell=(row,i)=>String(row[indices[i]]??'').trim();
 const integer=(row,i,n)=>{const s=cell(row,i).replace(/,/g,'');if(!/^\d+$/.test(s)||Number(s)>1e9)throw Error((n+2)+'행 '+expected[i]+': 0~10억 사이 정수를 입력해 주세요.');return Number(s)};
 return parsed.map((row,n)=>type==='projects'?{code:cell(row,0),name:cell(row,1),ownerId:cell(row,2)||owner}:{code:cell(row,0),name:cell(row,1),unit:cell(row,2),plan:Array.from({length:12},(_,i)=>integer(row,3+i,n)),actual:Array.from({length:12},(_,i)=>integer(row,15+i,n))});
}
function clearMigrationPreview(f){migrationPreviews.delete(f);const b=f.querySelector('[data-migration-commit]');if(b)b.disabled=true;const r=f.querySelector('[data-migration-result]');if(r)r.textContent=''}
function migrationTypeChanged(f){const type=f.elements.type.value;f.querySelector('[data-migration-owner]').hidden=type!=='projects';f.querySelector('[data-migration-hint]').textContent=type==='projects'?'사업코드, 사업명은 필수입니다. 담당자ID를 비우면 선택한 기본 담당자가 배정됩니다.':'사업 목록을 먼저 등록하세요. 1~12월 목표와 실적은 빈칸 대신 0을 입력합니다.'}
function migrationTemplate(type){
 const header=migrationHeaders[type];if(!header)return;
 const example=type==='projects'?['S001','경로식당','']:['S001','연인원','명',...Array(12).fill(100),...Array(12).fill(0)];
 const url=URL.createObjectURL(new Blob(['\uFEFF'+header.join(',')+'\r\n'+example.join(',')+'\r\n'],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=type==='projects'?'복지온_사업이관_양식.csv':'복지온_월별실적이관_양식.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
async function migrationRun(f,commit=false){
 if(busy||data.role!=='admin')return;const activeOrg=org,output=f.querySelector('[data-migration-result]'),controls=[...f.querySelectorAll('button,input,select,textarea')],previewButton=f.querySelector('[data-migration-commit]');
 const prior=migrationPreviews.get(f);if(commit&&(!prior||prior.org!==activeOrg||!confirm(prior.payload.rows.length+'개 신규 항목을 등록하시겠습니까? 기존 자료는 변경하지 않습니다.')))return;
 const values=commit?prior.payload:{type:f.elements.type.value,year:Number(f.elements.year.value),ownerId:f.elements.ownerId.value};const file=f.elements.migrationFile.files[0],raw=f.elements.migrationText.value;
 clearMigrationPreview(f);busy=true;controls.forEach(x=>x.disabled=true);output.textContent=commit?'등록 중입니다.':'자료 확인 중입니다.';
 try{
  if(!commit){if(file&&raw.trim())throw Error('파일과 붙여넣기 중 하나만 사용해 주세요.');if(file&&file.size>250000)throw Error('파일은 250KB 이하로 나누어 주세요.');const input=file?migDecode(await file.arrayBuffer()):raw;values.rows=parseMigrationRows(input,values.type,values.ownerId);delete values.ownerId;if(JSON.stringify(values).length>47000)throw Error('입력량이 많습니다. 행 수를 줄여 주세요.')}
  const r=await api({...values,action:commit?'migration_commit':'migration_preview'});
  if(activeOrg!==org||!f.isConnected)return;
  if(commit){say(r.count+'개 항목을 등록했습니다. 사업·성과관리에서 확인할 수 있습니다.');await load();return}
  if(!r.ok){output.innerHTML='<p class="notice">등록할 수 없습니다. 아래 내용을 수정한 뒤 다시 확인하세요.</p>'+table(['행','오류'],(r.errors||[]).map(e=>[esc(e.row),esc(e.message)]));return}
  values.rows=r.rows; migrationPreviews.set(f,{org:activeOrg,payload:values});const list=values.rows;output.innerHTML='<p class="notice">'+list.length+'행 검증 완료 · 아직 등록되지 않았습니다.</p>'+table(values.type==='projects'?['사업코드','사업명','담당자']:['사업코드','성과지표','단위','연간 목표','연간 실적'],list.map(row=>values.type==='projects'?[esc(row.code),esc(row.name),esc(name(row.ownerId))]:[esc(row.code),esc(row.name),esc(row.unit),fmt(sum(row.plan)),fmt(sum(row.actual))]));
 }catch(e){if(f.isConnected)output.textContent=e.message;say(e.message)}
 finally{busy=false;controls.forEach(x=>x.disabled=false);if(previewButton)previewButton.disabled=!migrationPreviews.has(f)}
}
function migrationSubmit(b,f){if(b.action!=='migration_preview')return false;void migrationRun(f);return true}
function migrationClick(b){const f=b.closest('form[data-action="migration_preview"]');if(!f)return false;if('migrationTemplate'in b.dataset){migrationTemplate(f.elements.type.value);return true}if('migrationCommit'in b.dataset){void migrationRun(f,true);return true}return false}
document.addEventListener('input',e=>{const f=e.target.closest?.('form[data-action="migration_preview"]');if(f)clearMigrationPreview(f)});
document.addEventListener('change',e=>{const f=e.target.closest?.('form[data-action="migration_preview"]');if(f){clearMigrationPreview(f);if(e.target.name==='type')migrationTypeChanged(f)}});
