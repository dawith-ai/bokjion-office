import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { processOffice } from "../lib/office.mjs";

const sqlite = new DatabaseSync(":memory:");
const migrations = new URL("../drizzle/", import.meta.url);
for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
  sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
}

let beforeBatch;
const db = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return { bind(...args) {
      return {
        async first() { return statement.get(...args) ?? null; },
        async all() { return { results: statement.all(...args) }; },
        run() { return { meta: { changes: statement.run(...args).changes } }; },
      };
    } };
  },
  async batch(statements) {
    if (beforeBatch) {
      const callback = beforeBatch;
      beforeBatch = null;
      await callback();
    }
    sqlite.exec("BEGIN");
    try {
      const output = statements.map(statement => statement.run());
      sqlite.exec("COMMIT");
      return output;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  },
};

async function call(userId, org, body, status = 200) {
  const base = "https://office.example";
  const url = new URL("/api/office", base);
  if (org) url.searchParams.set("org", org);
  const request = new Request(url, body ? {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify(body),
  } : {});
  const user = { id: userId, email: userId.toLowerCase() + "@example.com", name: userId };
  const response = await processOffice(request, db, user);
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify({ body, payload }));
  return payload;
}

const { id: org } = await call("owner", "", { action: "create_org", name: "테스트 기관" }, 201);
const { id: other } = await call("outside", "", { action: "create_org", name: "다른 기관" }, 201);
for (const [employee, role] of [["author", "staff"], ["first", "manager"], ["second", "finance"], ["otherReviewer", "manager"]]) {
  await call("owner", org, { action: "invite", email: employee + "@example.com", role });
  await call(employee, org, { action: "join" });
}

const makeDepartment = { action: "admin_department_create", name: "복지사업팀" };
const { id: externalDept } = await call("outside", other, makeDepartment, 201);
const { id: department } = await call("owner", org, makeDepartment, 201);
await call("owner", org, makeDepartment, 409);
await call("author", org, makeDepartment, 403);
await call("owner", org, { action: "admin_department_save", id: department, version: 1, name: "지역복지팀" });
await call("owner", org, { action: "admin_department_save", id: department, version: 1, name: "이름 경합" }, 409);
await call("owner", org, { action: "admin_department_delete", id: externalDept, version: 1 }, 404);

const memberChange = { action: "admin_member_save", userId: "author", role: "staff", expectedRole: "staff",
  departmentId: department, expectedDepartmentId: "" };
await call("owner", org, { ...memberChange, departmentId: externalDept }, 404);
await call("owner", org, { ...memberChange, userId: "outside" }, 404);
await call("owner", org, { ...memberChange, role: "admin" }, 403);
await call("owner", org, { ...memberChange, userId: "owner", expectedRole: "admin" }, 403);
await call("owner", org, { ...memberChange, userId: "owner", role: "admin", expectedRole: "admin" });
await call("owner", org, memberChange);
await call("owner", org, { ...memberChange, departmentId: "", expectedDepartmentId: department });
await call("owner", org, memberChange);
await call("owner", org, memberChange, 409);
const roster = (await call("author", org)).adminSettings;
assert.equal(roster.departments[0].name, "지역복지팀");
assert.ok(roster.memberDepartments.some(row => row.user_id === "author" && row.department_id === department));
assert.ok(roster.memberDepartments.some(row => row.user_id === "owner" && row.department_id === department));
await call("owner", org, { action: "admin_department_delete", id: department, version: 2 }, 409);

const makeTemplate = {
  action: "admin_template_create", name: "업무 인수인계", kind: "업무 협조",
  title: "인수인계 요청", body: "협조 내용을 입력해 주세요.", approvers: ["first", "second", "owner"],
};
await call("author", org, makeTemplate, 403);
await call("owner", org, { ...makeTemplate, approvers: ["first", "first"] }, 400);
await call("owner", org, { ...makeTemplate, approvers: ["first", "outside"] }, 400);
await call("owner", org, { ...makeTemplate, approvers: ["author"] }, 400);
const { id: templateId } = await call("owner", org, makeTemplate, 201);
await call("owner", org, makeTemplate, 409);
const template = (await call("author", org)).adminSettings.templates[0];
assert.deepEqual(template.approvers, makeTemplate.approvers);
assert.equal(template.body, makeTemplate.body);
assert.equal((await call("outside", other)).adminSettings.templates.length, 0);

const submit = {
  action: "admin_template_submit", templateId, version: 1, title: "인수인계 일정", body: "다음 주 교육 일정 공유",
  kind: "일반 기안", approvers: ["author"],
};
// The author's own step is skipped: the owner's document goes to the other two.
const { id: ownerDoc } = await call("owner", org, submit, 201);
assert.deepEqual((await call("owner", org)).documents.find(d => d.id === ownerDoc).approvers, ["first", "second"]);
await call("owner", org, { action: "withdraw", id: ownerDoc, version: 1 });
await call("outside", other, submit, 404);
const { id: firstDoc } = await call("author", org, submit, 201);
const pending = (await call("author", org)).documents.find(document => document.id === firstDoc);
assert.equal(pending.kind, makeTemplate.kind);
assert.equal(pending.body, submit.body);
assert.deepEqual(pending.approvers, makeTemplate.approvers);
await call("second", org, { action: "approve", id: firstDoc, version: 1 }, 403);

const demote = {
  action: "admin_member_save", userId: "first", role: "staff", expectedRole: "manager",
  departmentId: department, expectedDepartmentId: "",
};
await call("owner", org, demote, 409);
assert.ok(!(await call("owner", org)).adminSettings.memberDepartments.some(row => row.user_id === "first"));
await call("owner", org, {
  ...makeTemplate, action: "admin_template_save", id: templateId, version: 1, approvers: ["owner"],
});
await call("author", org, submit, 409);
await call("owner", org, demote, 409);
await call("first", org, { action: "approve", id: firstDoc, version: 1 });
await call("owner", org, demote);
await call("owner", org, { action: "admin_template_delete", id: templateId, version: 2 });
await call("second", org, { action: "approve", id: firstDoc, version: 2 });
await call("owner", org, { action: "approve", id: firstDoc, version: 3 });
assert.equal((await call("author", org)).documents.find(document => document.id === firstDoc).status, "approved");

const manualDocument = {
  action: "create_doc", kind: "일반 기안", title: "동시 요청 검증", body: "절차 검증", approvers: ["otherReviewer"],
};
const competingDemotion = { ...demote, userId: "otherReviewer", departmentId: "" };
beforeBatch = () => call("owner", org, competingDemotion);
await call("author", org, manualDocument, 409);
assert.ok(!(await call("author", org)).documents.some(document => document.title === manualDocument.title));
await call("owner", org, { ...competingDemotion, role: "manager", expectedRole: "staff" });

beforeBatch = () => call("author", org, manualDocument, 201);
await call("owner", org, competingDemotion, 409);
assert.equal((await call("otherReviewer", org)).role, "manager");

console.log("PASS: departments, member role protection, template authorization and snapshots, sequential approval, concurrent approval path protection");

// v0.15 schema-free custom inputs are authoritative on the server. The
// employee can only submit within the template's department/role audience.
const customTemplate = {
  ...makeTemplate, name: '외부교육 신청', title: '교육 참가 요청', body: '',
  approvers: ['owner'], allowedRoles: ['staff'], departmentId: department,
  fields: [
    { label: '교육 장소', type: 'text', required: true },
    { label: '교육 날짜', type: 'date', required: true },
    { label: '참가비', type: 'number', required: false },
    { label: '교육 유형', type: 'select', required: true, options: ['온라인','집합'] },
    { label: '주요 내용', type: 'long', required: false },
  ],
};
await call('owner', org, { ...customTemplate, fields: [...customTemplate.fields, { ...customTemplate.fields[0], label:'교육장소' }] }, 400);
await call('owner', org, { ...customTemplate, fields: [{ label:'잘못된 옵션',type:'select',required:true,options:['온라인'] }] }, 400);
await call('owner', org, { ...customTemplate, allowedRoles:['outsider'] }, 400);
await call('owner', org, { ...customTemplate, departmentId:externalDept }, 400);
const {id: customId} = await call('owner', org, customTemplate, 201);
const found = (await call('author',org)).adminSettings.templates.find(t=>t.id===customId);
assert.equal(found.fields.length,5);
assert.equal(found.fields[0].id,'f1');
assert.equal(found.body,'');
assert.deepEqual(found.allowedRoles,['staff']);
assert.ok(!(await call('second',org)).adminSettings.templates.some(t=>t.id===customId));
assert.ok((await call('owner',org)).adminSettings.templates.some(t=>t.id===customId));
const customSubmit = {action:'admin_template_submit',templateId:customId,version:1,title:'교육 참가',body:'',
  fieldValues:{f1:'교육장 <테스트>',f2:'2026-12-22',f3:'0',f4:'집합',f5:'일정 공유\n참여 계획'}};
await call('second',org,customSubmit,403);
await call('owner',org,customSubmit,403);
await call('outside',other,customSubmit,404);
await call('author',org,{...customSubmit,fieldValues:{}},400);
await call('author',org,{...customSubmit,fieldValues:{...customSubmit.fieldValues,f2:'2026-02-30'}},400);
await call('author',org,{...customSubmit,fieldValues:{...customSubmit.fieldValues,f3:'문자'}},400);
await call('author',org,{...customSubmit,fieldValues:{...customSubmit.fieldValues,f4:'기타'}},400);
await call('author',org,{...customSubmit,fieldValues:{...customSubmit.fieldValues,f6:'추가 항목'}},400);
const {id:customDoc} = await call('author',org,customSubmit,201);
const customResult = (await call('author',org)).documents.find(d=>d.id===customDoc);
assert.match(customResult.body,/^DWDOC1:<h3>양식 입력 항목/);
assert.match(customResult.body,/교육장 &lt;테스트&gt;/);
assert.match(customResult.body,/<td>0<\/td>/);
assert.match(customResult.body,/일정 공유<br>참여 계획/);
// Scope is rechecked in the actual INSERT, not just at the time of reading.
beforeBatch = () => call('owner',org,{...memberChange,departmentId:'',expectedDepartmentId:department});
await call('author',org,customSubmit,409);
assert.ok(!(await call('author',org)).adminSettings.templates.some(t=>t.id===customId));
await call('author',org,customSubmit,403);
await call('owner',org,memberChange);
// Subsequent revisions never mutate a submitted template's captured values.
await call('owner',org,{...customTemplate,action:'admin_template_save',id:customId,version:1,
  fields:[{label:'새 항목',type:'text',required:true}]});
await call('author',org,customSubmit,409);
assert.equal((await call('author',org)).documents.find(d=>d.id===customDoc).body,customResult.body);
const {id: unassigned} = await call('owner',org,{action:'admin_department_create',name:'미배정 부서'},201);
const {id: depTemplate} = await call('owner',org,{...customTemplate,name:'부서 전용 양식',departmentId:unassigned},201);
await call('owner',org,{action:'admin_department_delete',id:unassigned,version:1},409);
await call('owner',org,{action:'admin_template_delete',id:depTemplate,version:1});
await call('owner',org,{action:'admin_department_delete',id:unassigned,version:1});
console.log('PASS: custom template field validation, role/department visibility and race protection, escaped immutable submission snapshots');
