function adminSettingsOption(value, label, selected) {
  return `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
}

function adminApproverRow(approverId, index) {
  const candidates = data.members.filter(member => member.role !== 'staff');
  const options = adminSettingsOption('', '직원 선택', !approverId) + candidates.map(member =>
    adminSettingsOption(member.user_id, `${member.name} · ${roles[member.role]}`, member.user_id === approverId),
  ).join('');
  return `<div class="approver">
    <select data-admin-approver aria-label="결재자 ${index + 1}" required>${options}</select>
    ${index ? `<button type="button" data-admin-approver-remove aria-label="결재자 ${index + 1} 삭제">삭제</button>` : ''}
  </div>`;
}

const adminFieldTypes = { text:'짧은 글', long:'긴 글', date:'날짜', number:'숫자', select:'선택 목록' };
function adminFieldRow(field={},index=0) {
  const type=field.type||'text';
  return `<fieldset class="workform" data-template-field-row><legend>항목 ${index+1}</legend>
    <div class="form-grid">
      <label>항목 이름<input maxlength="60" data-field-label value="${esc(field.label)}" placeholder="예: 교육 장소" required></label>
      <label>입력 종류<select data-field-type>${Object.entries(adminFieldTypes).map(([id,label])=>adminSettingsOption(id,label,id===type)).join('')}</select></label>
    </div>
    <label data-options-wrap${type==='select'?'':' hidden'}>선택지 (한 줄에 하나)<textarea data-field-options rows="3" maxlength="1000"${type==='select'?' required':' disabled'}>${esc((field.options||[]).join('\n'))}</textarea></label>
    <div class="actions"><label><input type="checkbox" data-field-required${field.required?' checked':''}> 필수 입력</label>
      <button type="button" data-field-remove aria-label="항목 ${index+1} 삭제">항목 삭제</button></div>
  </fieldset>`;
}
function adminTemplateFieldValues(rows) {
  return [...rows.querySelectorAll('[data-template-field-row]')].map(row=>({
    label:row.querySelector('[data-field-label]').value,
    type:row.querySelector('[data-field-type]').value,
    required:row.querySelector('[data-field-required]').checked,
    options:row.querySelector('[data-field-options]').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
  }));
}
function adminTemplateFields(template) {
  const fields=template?.fields||[];
  const allowed=template?.allowedRoles||[];
  return `<section><h3>작성자 입력 항목</h3>
    <p class="muted">필요한 항목을 추가하고 필수 입력 여부를 선택하세요. 상신 시 실제 입력값이 결재문서에 표로 기록됩니다.</p>
    <div data-template-fields>${fields.map(adminFieldRow).join('')}</div>
    <button type="button" data-field-add ${fields.length>=12?'disabled':''}>입력 항목 추가</button>
  </section>
  <section><h3>작성 가능 대상</h3><p class="muted">역할을 선택하지 않으면 모든 역할이 작성할 수 있습니다. 특정 부서만 허용할 수도 있습니다.</p>
    <div class="actions">${Object.entries(roles).map(([id,label])=>`<label><input type="checkbox" data-template-role value="${esc(id)}"${allowed.includes(id)?' checked':''}> ${esc(label)}</label>`).join('')}</div>
    <label>작성 가능 부서<select name="departmentId">${adminSettingsOption('','모든 부서',!template?.departmentId)+data.adminSettings.departments.map(dept=>adminSettingsOption(dept.id,dept.name,dept.id===template?.departmentId)).join('')}</select></label>
  </section>`;
}
function adminTemplateUsable(template) {
  const department=data.adminSettings.memberDepartments.find(row=>row.user_id===data.user.id)?.department_id||'';
  return !template.approvers.includes(data.user.id)&&
    (!template.allowedRoles?.length||template.allowedRoles.includes(data.role))&&
    (!template.departmentId||template.departmentId===department);
}
function renderTemplateInputs(template) {
  if(!template?.fields?.length)return '';
  return '<fieldset class="workform"><legend>양식 입력 항목</legend>'+template.fields.map(field=>{
    const attrs=' data-field-value="'+esc(field.id)+'"'+(field.required?' required':'');
    const label=esc(field.label)+(field.required?' (필수)':'');
    const control=field.type==='long'?'<textarea'+attrs+' rows="4" maxlength="2000"></textarea>':field.type==='select'?
      '<select'+attrs+'><option value="">선택하세요</option>'+field.options.map(v=>adminSettingsOption(v,v,false)).join('')+'</select>':
      '<input'+attrs+' type="'+(field.type==='date'?'date':field.type==='number'?'number':'text')+'"'+(field.type==='number'?' step="any"':' maxlength="300"')+'>';
    return '<label>'+label+control+'</label>';
  }).join('')+'</fieldset>';
}

function adminTemplateForm(template) {
  const options = kinds.map(kind => adminSettingsOption(kind, kind, kind === template?.kind)).join('');
  const steps = template?.approvers ?? [''];
  return `<form class="workform" data-action="${template ? 'admin_template_save' : 'admin_template_create'}">
    ${template ? `<input type="hidden" name="id" value="${esc(template.id)}">
      <input type="hidden" name="version" value="${esc(template.version)}">` : ''}
    <label>양식 이름<input name="name" maxlength="80" value="${esc(template?.name)}" required></label>
    <label>문서 종류<select name="kind">${options}</select></label>
    <label>기본 제목<input name="title" maxlength="150" value="${esc(template?.title)}" required></label>
    <label>본문 양식</label>${DawithEditor.field(template?.body||"",template?.kind||"일반 기안")}
    ${adminTemplateFields(template)}
    <p class="muted">결재자는 위에서부터 순서대로 문서를 처리합니다.</p>
    <div data-admin-approver-rows>${steps.map(adminApproverRow).join('')}</div>
    <div${steps.length >= 8 ? ' hidden' : ''}><button type="button" data-admin-approver-add>결재자 추가</button></div>
    <div class="actions"><button class="primary">${template ? '양식 저장' : '양식 추가'}</button>
      ${template ? `<button type="button" data-admin-template-delete="${esc(template.id)}" data-version="${esc(template.version)}">양식 삭제</button>` : ''}
    </div>
  </form>`;
}

function renderAdminTemplateSubmit() {
  const templates = data.adminSettings?.templates ?? [];
  if (!templates.length) return '';
  const applicable = templates.filter(adminTemplateUsable);
  if (!applicable.length) {
    return '<section class="panel"><h2>결재 양식으로 기안</h2><p class="muted">현재 역할·부서에서 작성할 수 있고 본인이 결재자가 아닌 양식이 없습니다.</p></section>';
  }
  return `<section class="panel" id="custom-template-compose">
    <h2>결재 양식으로 기안</h2>
    <form class="workform" data-action="admin_template_submit">
      <input type="hidden" name="version">
      <label>결재 양식<select name="templateId" data-admin-template-select required>
        ${adminSettingsOption('', '양식 선택', true)}
        ${applicable.map(template => adminSettingsOption(template.id, template.name, false)).join('')}
      </select></label>
      <p class="muted" data-admin-template-route aria-live="polite"></p>
      <label>제목<input name="title" maxlength="150" required></label>
      <div data-admin-template-fields></div>
      <label>내용</label>${DawithEditor.field("","일반 기안")}
      <div class="actions"><button class="primary">양식으로 상신</button></div>
    </form>
  </section>`;
}

function renderAdminSettings(box) {
  const { departments, memberDepartments, templates } = data.adminSettings;
  const assigned = new Map(memberDepartments.map(row => [row.user_id, row.department_id]));
  const departmentNames = new Map(departments.map(department => [department.id, department.name]));
  const admin = data.role === 'admin';

  const departmentList = departments.map(department => {
    if (!admin) return `<li>${esc(department.name)}</li>`;
    return `<li><form class="workform" data-action="admin_department_save">
      <input type="hidden" name="id" value="${esc(department.id)}">
      <input type="hidden" name="version" value="${esc(department.version)}">
      <label>부서 이름<input name="name" maxlength="80" value="${esc(department.name)}" required></label>
      <div class="actions"><button>이름 저장</button>
        <button type="button" data-admin-department-delete="${esc(department.id)}" data-version="${esc(department.version)}">부서 삭제</button>
      </div></form></li>`;
  }).join('');

  const roster = data.members.map(member => {
    const departmentId = assigned.get(member.user_id) ?? '';
    const summary = `${esc(member.name)} · ${esc(roles[member.role])} · ${esc(departmentNames.get(departmentId) ?? '부서 미배정')}`;
    if (!admin) return `<li>${summary}</li>`;
    const departmentOptions = adminSettingsOption('', '부서 미배정', !departmentId) + departments.map(department =>
      adminSettingsOption(department.id, department.name, department.id === departmentId),
    ).join('');
    return `<li><details class="work-details"><summary>${summary}</summary>
      <form class="workform" data-action="admin_member_save">
        <input type="hidden" name="userId" value="${esc(member.user_id)}">
        <input type="hidden" name="expectedRole" value="${esc(member.role)}">
        <input type="hidden" name="expectedDepartmentId" value="${esc(departmentId)}">
        <label>부서<select name="departmentId">${departmentOptions}</select></label>
        ${member.role === 'admin' ? '<input type="hidden" name="role" value="admin">' : `<label>역할<select name="role">
          ${Object.entries(roles).filter(([id]) => id !== 'admin').map(([id, label]) => adminSettingsOption(id, label, id === member.role)).join('')}
        </select></label>`}
        <div class="actions"><button>직원 설정 저장</button></div>
      </form></details></li>`;
  }).join('');

  box.innerHTML = `<section class="panel"><h2>부서</h2>
    <ul class="list">${departmentList || '<li class="muted">등록된 부서가 없습니다.</li>'}</ul>
    ${admin ? `<form class="workform" data-action="admin_department_create">
      <label>새 부서 이름<input name="name" maxlength="80" required></label>
      <div class="actions"><button class="primary">부서 추가</button></div>
    </form>` : ''}
  </section>
  <section class="panel"><h2>직원 및 소속</h2><ul class="list">${roster}</ul></section>
  ${admin ? `<section class="panel"><h2>결재 양식 관리</h2>
    <ul class="list">${templates.map(template => `<li><details class="work-details">
      <summary>${esc(template.name)} · ${esc(template.kind)} · 결재 ${template.approvers.length}단계${template.fields?.length?' · 입력 항목 '+template.fields.length+'개':''}${template.allowedRoles?.length||template.departmentId?' · 작성 대상 제한':''}</summary>
      ${adminTemplateForm(template)}
    </details></li>`).join('')}</ul>
    <details class="work-details"><summary>새 결재 양식</summary>${adminTemplateForm(null)}</details>
  </section>` : renderAdminTemplateSubmit()}`;
}

function adminSettingsSubmit(b, form) {
  if (b.action === 'admin_template_create' || b.action === 'admin_template_save') {
    b.approvers = Array.from(form.querySelectorAll('[data-admin-approver]'), select => select.value);
    b.fields = adminTemplateFieldValues(form.querySelector('[data-template-fields]'));
    b.allowedRoles = [...form.querySelectorAll('[data-template-role]:checked')].map(input=>input.value);
  }
  if(b.action==='admin_template_submit'){
    b.fieldValues=Object.fromEntries([...form.querySelectorAll('[data-field-value]')].map(input=>[input.dataset.fieldValue,input.value]));
  }
  if (b.action?.startsWith('admin_') && b.version !== undefined) b.version = Number(b.version);
  return b;
}

document.addEventListener('change', event => {
  if (event.target.matches('[data-field-type]')) {
    const row=event.target.closest('[data-template-field-row]'),options=row.querySelector('[data-field-options]');
    const show=event.target.value==='select';row.querySelector('[data-options-wrap]').hidden=!show;options.disabled=!show;options.required=show;
    return;
  }
  if (!event.target.matches('[data-admin-template-select]')) return;
  const form = event.target.form;
  const template = data.adminSettings.templates.find(item => item.id === event.target.value);
  form.elements.version.value = template?.version ?? '';
  form.elements.title.value = template?.title ?? '';
  const editor=form.querySelector('.dawith-editor');
  if(editor)editor.outerHTML=DawithEditor.field(template?.body||'',template?.kind||'일반 기안');
  form.querySelector('[data-admin-template-fields]').innerHTML=renderTemplateInputs(template);
  const route = form.querySelector('[data-admin-template-route]');
  route.textContent = template ? `${template.kind} · ${template.approvers.map(name).join(' → ')}` : '';
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || busy) return;
  const fields = button.dataset;
  if ('fieldAdd' in fields || 'fieldRemove' in fields) {
    const form=button.form, rows=form.querySelector('[data-template-fields]');
    if('fieldAdd' in fields){
      const count=rows.children.length;
      if(count<12){rows.insertAdjacentHTML('beforeend',adminFieldRow({},count));rows.lastElementChild.querySelector('[data-field-label]').focus()}
    }else{button.closest('[data-template-field-row]').remove();form.querySelector('[data-field-add]').focus()}
    [...rows.children].forEach((row,i)=>{row.querySelector('legend').textContent='항목 '+(i+1);row.querySelector('[data-field-remove]').setAttribute('aria-label','항목 '+(i+1)+' 삭제')});
    form.querySelector('[data-field-add]').disabled=rows.children.length>=12;
    return;
  }
  if ('adminApproverAdd' in fields || 'adminApproverRemove' in fields) {
    const form = button.form;
    const rows = form.querySelector('[data-admin-approver-rows]');
    const approvers = Array.from(rows.querySelectorAll('[data-admin-approver]'), select => select.value);
    const clickedIndex = Array.from(rows.children).indexOf(button.closest('.approver'));
    if ('fieldAdd' in fields || 'fieldRemove' in fields) {
    const form=button.form, rows=form.querySelector('[data-template-fields]');
    if('fieldAdd' in fields){
      const count=rows.children.length;
      if(count<12){rows.insertAdjacentHTML('beforeend',adminFieldRow({},count));rows.lastElementChild.querySelector('[data-field-label]').focus()}
    }else{button.closest('[data-template-field-row]').remove();form.querySelector('[data-field-add]').focus()}
    [...rows.children].forEach((row,i)=>{row.querySelector('legend').textContent='항목 '+(i+1);row.querySelector('[data-field-remove]').setAttribute('aria-label','항목 '+(i+1)+' 삭제')});
    form.querySelector('[data-field-add]').disabled=rows.children.length>=12;
    return;
  }
  if ('adminApproverAdd' in fields && approvers.length < 8) approvers.push('');
    if ('adminApproverRemove' in fields && clickedIndex > 0) approvers.splice(clickedIndex, 1);
    rows.innerHTML = approvers.map(adminApproverRow).join('');
    form.querySelector('[data-admin-approver-add]').parentElement.hidden = approvers.length >= 8;
    const focusIndex = clickedIndex < 0 ? approvers.length - 1 : Math.min(clickedIndex, approvers.length - 1);
    rows.querySelectorAll('select')[focusIndex].focus();
  }
  if (fields.adminDepartmentDelete && confirm('이 부서를 삭제하시겠습니까?')) {
    action({ action: 'admin_department_delete', id: fields.adminDepartmentDelete, version: Number(fields.version) });
  }
  if (fields.adminTemplateDelete && confirm('이 결재 양식을 삭제하시겠습니까?')) {
    action({ action: 'admin_template_delete', id: fields.adminTemplateDelete, version: Number(fields.version) });
  }
});
