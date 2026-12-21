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
  const applicable = templates.filter(template => !template.approvers.includes(data.user.id));
  if (!applicable.length) {
    return '<section class="panel"><h2>결재 양식으로 기안</h2><p class="muted">본인이 결재자로 지정된 양식은 상신할 수 없습니다.</p></section>';
  }
  return `<section class="panel">
    <h2>결재 양식으로 기안</h2>
    <form class="workform" data-action="admin_template_submit">
      <input type="hidden" name="version">
      <label>결재 양식<select name="templateId" data-admin-template-select required>
        ${adminSettingsOption('', '양식 선택', true)}
        ${applicable.map(template => adminSettingsOption(template.id, template.name, false)).join('')}
      </select></label>
      <p class="muted" data-admin-template-route aria-live="polite"></p>
      <label>제목<input name="title" maxlength="150" required></label>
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
      <summary>${esc(template.name)} · ${esc(template.kind)} · 결재 ${template.approvers.length}단계</summary>
      ${adminTemplateForm(template)}
    </details></li>`).join('')}</ul>
    <details class="work-details"><summary>새 결재 양식</summary>${adminTemplateForm(null)}</details>
  </section>` : renderAdminTemplateSubmit()}`;
}

function adminSettingsSubmit(b, form) {
  if (b.action === 'admin_template_create' || b.action === 'admin_template_save') {
    b.approvers = Array.from(form.querySelectorAll('[data-admin-approver]'), select => select.value);
  }
  if (b.action?.startsWith('admin_') && b.version !== undefined) b.version = Number(b.version);
  return b;
}

document.addEventListener('change', event => {
  if (!event.target.matches('[data-admin-template-select]')) return;
  const form = event.target.form;
  const template = data.adminSettings.templates.find(item => item.id === event.target.value);
  form.elements.version.value = template?.version ?? '';
  form.elements.title.value = template?.title ?? '';
  const editor=form.querySelector('.dawith-editor');
  if(editor)editor.outerHTML=DawithEditor.field(template?.body||'',template?.kind||'일반 기안');
  const route = form.querySelector('[data-admin-template-route]');
  route.textContent = template ? `${template.kind} · ${template.approvers.map(name).join(' → ')}` : '';
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || busy) return;
  const fields = button.dataset;
  if ('adminApproverAdd' in fields || 'adminApproverRemove' in fields) {
    const form = button.form;
    const rows = form.querySelector('[data-admin-approver-rows]');
    const approvers = Array.from(rows.querySelectorAll('[data-admin-approver]'), select => select.value);
    const clickedIndex = Array.from(rows.children).indexOf(button.closest('.approver'));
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
