// 설정 묶음과 설정 파일. 묶음도 설정 파일과 같은 형식이며, 가져오기는 더하기만 한다.
import { adminSettingsAction, decodeTemplate } from "./admin-settings.mjs";
import { generalDocumentKinds } from "./document-kinds.mjs";
import { defaultSettings, normalizeSettings, loadOrgSettings, writeOrgSettings } from "./org-settings.mjs";

const format = "bokjion-office-settings";
const slotNames = ["head", "manager", "finance"];
const approverRoles = ["admin", "manager", "finance"];
const allRoles = [...approverRoles, "staff"];
const partNames = ["settings", "departments", "templates"];

const table = (...heads) => "<table><tbody><tr>" + heads.map(h => "<th>" + h + "</th>").join("") + "</tr>" +
  ("<tr>" + "<td><br></td>".repeat(heads.length) + "</tr>").repeat(2) + "</tbody></table>";
const guide = (lines, heads) => "DWDOC1:" + lines.map(line => "<p>" + line + "</p>").join("") + table(...heads);
const field = (label, type = "text", required = true, options = []) => ({ label, type, required, options });
const template = (name, kind, title, fields, lines, heads) =>
  ({ name, kind, title, body: guide(lines, heads), fields, allowedRoles: [] });

const purchase = template("물품 구입 요청서", "일반 기안", "물품 구입 요청", [
  field("품명"), field("수량", "number"), field("예상 금액", "number"),
  field("구입처", "text", false), field("필요한 날", "date", false), field("사유", "long"),
], ["사야 하는 물품과 까닭을 위 항목에 적습니다.", "품목이 여러 개면 아래 표에 나누어 적습니다.",
  "견적서가 있으면 첨부합니다."], ["품목", "수량", "금액"]);
const trip = template("출장·외근 신청서", "일반 기안", "출장·외근 신청", [
  field("날짜", "date"), field("장소"), field("목적", "long"),
  field("이동 수단", "select", false, ["도보", "대중교통", "기관 차량", "개인 차량"]),
], ["나가기 전에 올립니다.", "다녀오는 시간과 연락 방법을 아래 표에 적습니다.",
  "비용이 들면 예상 금액을 함께 적습니다."], ["출발·복귀 시각", "연락 방법", "예상 비용"]);
const vehicle = template("차량 운행 일지", "업무일지", "차량 운행 일지", [
  field("운행일", "date"), field("출발지와 도착지"), field("운행 거리 km", "number"),
  field("운행 목적"), field("주유", "select", false, ["안 함", "함"]),
], ["운행을 마친 날에 적습니다.", "중간에 들른 곳은 아래 표에 적습니다.",
  "차량에 이상이 있으면 함께 알립니다."], ["들른 곳", "시각", "비고"]);
const program = template("프로그램 실시 보고", "사업 결과보고", "프로그램 실시 보고", [
  field("프로그램 이름"), field("실시일", "date"), field("참여 인원", "number"),
  field("진행 내용", "long"), field("다음에 고칠 점", "long", false),
], ["프로그램을 마친 뒤에 적습니다.", "참여자는 인원 수만 적습니다.",
  "진행 순서는 아래 표에 적습니다."], ["순서", "한 일", "비고"]);
const handover = template("인수인계 일지", "업무일지", "인수인계 일지", [
  field("근무일", "date"), field("근무 구분", "select", true, ["주간", "야간", "휴일"]),
  field("시설·업무 전달 사항", "long"), field("다음 근무자가 할 일", "long", false),
], ["생활인의 이름과 건강 정보는 적지 않습니다.", "시설과 업무에서 이어받을 일을 적습니다.",
  "시간이 정해진 일은 아래 표에 적습니다."], ["시각", "할 일", "확인"]);
const safety = template("안전 점검표", "업무일지", "안전 점검표", [
  field("점검일", "date"), field("소방", "select", true, ["이상 없음", "조치 필요"]),
  field("전기·가스", "select", true, ["이상 없음", "조치 필요"]), field("조치 내용", "long", false),
], ["정해진 점검일에 둘러보고 적습니다.", "조치가 필요하면 내용을 꼭 적습니다.",
  "그 밖의 점검 항목은 아래 표에 더합니다."], ["점검 항목", "결과", "조치"]);
const lecture = template("외부 강의 신고서", "일반 기안", "외부 강의 신고", [
  field("강의일", "date"), field("요청 기관"), field("주제"), field("사례금", "number", false),
  field("근무시간 중 여부", "select", true, ["근무시간 중", "근무시간 외"]),
], ["강의를 하기 전에 신고합니다.", "요청 공문이 있으면 첨부합니다.",
  "강의 시간과 장소는 아래 표에 적습니다."], ["시각", "장소", "비고"]);
const meeting = template("회의 결과 보고", "회의록", "회의 결과 보고", [
  field("회의일", "date"), field("참석 인원", "number", false),
  field("결정한 것", "long"), field("다음 회의까지 할 일", "long", false),
], ["회의를 마친 뒤에 올립니다.", "결정한 것과 남은 일을 나누어 적습니다.",
  "맡은 일과 기한은 아래 표에 적습니다."], ["할 일", "담당", "기한"]);

const off = { budget: false, accounting: false, performance: false, hr: true };
const hiddenSmall = ["업무 협조", "사업 계획서", "사업 결과보고"];
function preset(id, label, summary, modules, positions, selfFinal, hiddenKinds, templates, approverSlots, rules = {}) {
  return {
    id, summary,
    file: {
      format, formatVersion: 1, label, facilityType: id,
      settings: { modules, positions, hiddenKinds, approval: { selfFinal }, ...rules },
      departments: [], templates: templates.map(t => ({ ...t, approverSlots })),
    },
  };
}
export const presets = [
  preset("small-day", "소규모 이용시설", "지역아동센터, 주간보호처럼 직원이 적은 곳에 맞습니다.",
    off, ["시설장", "사회복지사", "직원"], true, hiddenSmall, [purchase, trip, vehicle, program], ["head"]),
  preset("residential", "생활·거주시설", "공동생활가정, 단기거주처럼 교대 근무하는 곳입니다.",
    off, ["시설장", "사무국장", "생활지도원", "사회복지사"], true, hiddenSmall,
    [purchase, trip, vehicle, program, handover, safety], ["head"], {
      shifts: [{ id: "day", name: "주간", start: "09:00", end: "18:00", breakMinutes: 60 },
        { id: "night", name: "야간", start: "18:00", end: "09:00", breakMinutes: 420 }],
    }),
  preset("center", "팀이 있는 센터·복지관", "팀을 두고 국장과 관장이 결재하는 곳입니다.",
    { budget: true, accounting: true, performance: true, hr: true }, ["관장", "국장", "팀장", "사회복지사"],
    false, [], [trip, lecture, meeting, vehicle], ["manager", "head"]),
];

const isObject = x => !!x && typeof x === "object" && !Array.isArray(x);

export function parseSettingsFile(input, fail) {
  const bad = label => fail(400, "설정 파일의 " + label + "을(를) 확인해 주세요.");
  const only = (value, keys, label) => {
    if (!isObject(value) || Object.keys(value).some(key => !keys.includes(key))) bad(label);
    return value;
  };
  const text = (value, max, label, min = 1) => {
    if (typeof value !== "string" || value.trim().length < min || value.length > max) bad(label);
    return value.trim();
  };
  const list = (value, max, label) => {
    if (!Array.isArray(value) || value.length > max) bad(label);
    return value;
  };

  if (!isObject(input) || input.format !== format) fail(400, "설정 파일이 아닙니다.");
  if (input.formatVersion !== 1) fail(400, "지원하지 않는 설정 파일 버전입니다.");
  if (JSON.stringify(input).length > 150000) fail(400, "설정 파일은 150,000자까지 가져올 수 있습니다.");
  only(input, ["format", "formatVersion", "label", "exportedAt", "appVersion", "facilityType",
    "settings", "departments", "templates"], "항목");
  for (const key of ["exportedAt", "appVersion"]) {
    if (input[key] !== undefined) text(input[key], 40, "만든 정보", 0);
  }
  const settings = only(input.settings ?? {},
    ["modules", "positions", "docNumber", "hiddenKinds", "workHours", "approval",
      "shifts", "workLimit", "leaveTypes"], "설정");
  if (settings.docNumber !== undefined) only(settings.docNumber, ["style", "digits"], "문서번호");
  if (settings.approval !== undefined) {
    only(settings.approval, ["selfFinal"], "결재");
    if (typeof settings.approval.selfFinal !== "boolean") bad("결재");
  }
  for (const key of ["modules", "workHours"]) {
    if (settings[key] !== undefined && !isObject(settings[key])) bad("설정");
  }

  // 사람을 뺀 파일이므로, 전결 검사를 통과시키려고 자리만 채워 검증한다.
  const base = defaultSettings();
  const selfFinal = settings.approval?.selfFinal ?? false;
  const full = normalizeSettings({
    ...base,
    facilityType: input.facilityType ?? "",
    modules: { ...base.modules, ...settings.modules },
    positions: settings.positions ?? base.positions,
    docNumber: { ...base.docNumber, ...settings.docNumber },
    hiddenKinds: settings.hiddenKinds ?? base.hiddenKinds,
    workHours: { ...base.workHours, ...settings.workHours },
    shifts: settings.shifts ?? base.shifts,
    workLimit: settings.workLimit ?? base.workLimit,
    leaveTypes: settings.leaveTypes ?? base.leaveTypes,
    approval: { headUserId: selfFinal ? "file-head" : "", selfFinal, defaultChain: [] },
  }, fail);
  const clean = {};
  for (const key of ["modules", "positions", "hiddenKinds", "workHours", "shifts", "workLimit", "leaveTypes"]) {
    if (settings[key] !== undefined) clean[key] = full[key];
  }
  if (settings.docNumber !== undefined) {
    clean.docNumber = { style: full.docNumber.style, digits: full.docNumber.digits };
  }
  if (settings.approval !== undefined) clean.approval = { selfFinal };

  const departments = list(input.departments ?? [], 20, "부서").map(name => text(name, 80, "부서 이름"));
  const templates = list(input.templates ?? [], 12, "양식 수").map(item => {
    only(item, ["name", "kind", "title", "body", "fields", "allowedRoles", "approverSlots"], "양식");
    if (!generalDocumentKinds.includes(item.kind)) bad("문서 종류");
    const fields = list(item.fields ?? [], 12, "입력 항목").map(f => {
      only(f, ["label", "type", "required", "options"], "입력 항목");
      const options = list(f.options ?? [], 12, "선택지").map(o => text(o, 80, "선택지"));
      if (typeof f.required !== "boolean") bad("입력 항목");
      return { label: text(f.label, 60, "항목 이름"), type: text(f.type, 10, "입력 종류"),
        required: f.required, options };
    });
    const allowedRoles = list(item.allowedRoles ?? [], 4, "작성 권한");
    if (allowedRoles.some(role => !allRoles.includes(role))) bad("작성 권한");
    const approverSlots = list(item.approverSlots, 4, "결재 자리");
    if (!approverSlots.length || approverSlots.some(slot => !slotNames.includes(slot))) bad("결재 자리");
    return {
      name: text(item.name, 80, "양식 이름"), kind: item.kind, title: text(item.title, 150, "기본 제목"),
      body: text(item.body, 20000, "본문", fields.length ? 0 : 1), fields, allowedRoles, approverSlots,
    };
  });
  return { format, formatVersion: 1, label: text(input.label, 60, "이름표"), facilityType: full.facilityType,
    settings: clean, departments, templates };
}

const norm = value => value.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

// 파일 내용과 지금 기관 상태를 맞춰 무엇이 바뀌는지 계산한다. 쓰지 않는다.
async function plan(file, slotMap, ctx) {
  const { all, one, org, fail } = ctx;
  const people = await all("SELECT user_id,role FROM members WHERE org_id=? AND role<>'retired'", org);
  const approvers = people.filter(p => approverRoles.includes(p.role)).map(p => p.user_id);
  const current = (await loadOrgSettings({ one, all, org })).settings;

  // 저장된 값에 남은 퇴직자는 다시 저장할 때 검증에 걸리므로 걸러 낸다.
  const headUserId = approvers.includes(current.approval.headUserId) ? current.approval.headUserId : "";
  const approval = {
    headUserId, selfFinal: !!headUserId && current.approval.selfFinal,
    defaultChain: current.approval.defaultChain.filter(id => approvers.includes(id)),
  };

  if (!isObject(slotMap) || Object.keys(slotMap).some(slot => !slotNames.includes(slot)) ||
      Object.values(slotMap).some(id => typeof id !== "string" || (id && !approvers.includes(id)))) {
    fail(400, "결재 자리에는 결재 권한이 있는 재직 직원을 골라 주세요.");
  }
  const used = slotNames.filter(slot => (slot === "head" && file.settings.approval) ||
    file.templates.some(t => t.approverSlots.includes(slot)));
  const slots = used.map(slot => {
    let auto = people.filter(p => p.role === (slot === "head" ? "admin" : slot)).map(p => p.user_id);
    if (slot === "head" && headUserId) auto = [headUserId];
    // 기관장을 정할 수 없으면 결재 권한이 있는 직원 가운데서 고른다.
    const candidates = slot === "head" && auto.length !== 1 ? approvers : auto;
    return { slot, candidates, chosen: slotMap[slot] || (auto.length === 1 ? auto[0] : "") };
  });
  const bySlot = new Map(slots.map(s => [s.slot, s]));

  const next = { ...current, approval: { ...approval } };
  const s = file.settings, skippedPositions = [];
  if (file.facilityType) next.facilityType = file.facilityType;
  for (const key of ["modules", "hiddenKinds", "workHours", "workLimit"]) if (s[key] !== undefined) next[key] = s[key];
  if (s.docNumber) next.docNumber = { ...current.docNumber, ...s.docNumber };
  if (s.positions) {
    const positions = [...current.positions], seen = new Set(positions.map(norm));
    for (const name of s.positions) {
      if (seen.has(norm(name))) continue;
      if (positions.length >= 12) { skippedPositions.push({ name, reason: "직위는 12개까지입니다." }); continue; }
      positions.push(name);
      seen.add(norm(name));
    }
    next.positions = positions;
  }
  // 근무조는 이름으로 견주어 없는 것만 더한다. 근무표가 가리키는 번호는 겹치지 않게 새로 붙인다.
  if (s.shifts) {
    const shifts = [...current.shifts];
    for (const shift of s.shifts) {
      if (shifts.some(x => norm(x.name) === norm(shift.name))) continue;
      if (shifts.length >= 8) { skippedPositions.push({ name: shift.name, reason: "근무조는 8개까지입니다." }); continue; }
      let id = shift.id;
      for (let n = 2; shifts.some(x => x.id === id); n++) id = shift.id.slice(0, 36) + "-" + n;
      shifts.push({ ...shift, id });
    }
    next.shifts = shifts;
  }
  // 휴가 종류도 이름으로 견준다. 같은 이름은 지금 기관이 정한 한도를 그대로 둔다.
  if (s.leaveTypes) {
    const types = [...current.leaveTypes];
    for (const type of s.leaveTypes) {
      if (types.some(x => norm(x.name) === norm(type.name))) continue;
      if (types.length >= 15) { skippedPositions.push({ name: type.name, reason: "휴가 종류는 15개까지입니다." }); continue; }
      let id = type.id;
      for (let n = 2; types.some(x => x.id === id); n++) id = type.id.slice(0, 36) + "-" + n;
      types.push({ ...type, id });
    }
    next.leaveTypes = types;
  }
  const head = bySlot.get("head")?.chosen;
  if (s.approval && head) {
    next.approval.headUserId = head;
    next.approval.selfFinal = s.approval.selfFinal;
  }

  const taken = async sql => new Set((await all(sql, org)).map(row => row.name));
  const departmentNames = await taken("SELECT name FROM departments WHERE org_id=?");
  const departments = { add: [], skip: [] };
  for (const name of file.departments) {
    if (departmentNames.has(name)) departments.skip.push(name);
    else departments.add.push(name);
    departmentNames.add(name);
  }
  const templateNames = await taken("SELECT name FROM approval_templates WHERE org_id=?");
  const templates = { add: [], skip: [] };
  for (const item of file.templates) {
    if (templateNames.has(item.name)) {
      templates.skip.push({ name: item.name, reason: "같은 이름의 양식이 있습니다." });
      continue;
    }
    templateNames.add(item.name);
    const picked = item.approverSlots.map(slot => bySlot.get(slot));
    // 후보가 없는 자리는 빼고, 후보가 여럿인데 고르지 않았으면 양식을 건너뛴다.
    const open = picked.some(p => !p.chosen && p.candidates.length);
    const chain = [...new Set(picked.map(p => p.chosen).filter(Boolean))];
    templates.add.push({ item, chain: open || !chain.length ? null : chain,
      choosable: picked.some(p => p.candidates.length) });
  }
  return { current, next, slots, departments, templates, skippedPositions };
}

const noApprover = "결재자를 정할 수 없습니다.";

function changes(current, next) {
  const pairs = ["facilityType", "modules", "positions", "docNumber", "hiddenKinds", "workHours", "shifts", "workLimit", "leaveTypes"]
    .map(key => [key, current[key], next[key]]);
  for (const key of ["headUserId", "selfFinal"]) {
    pairs.push(["approval." + key, current.approval[key], next.approval[key]]);
  }
  return pairs.filter(([, before, after]) => JSON.stringify(before) !== JSON.stringify(after))
    .map(([key, before, after]) => ({ key, before, after }));
}

async function exportFile(b, ctx) {
  const { all, one, org, now, fail, required } = ctx;
  const label = required(b.label, 60, "파일 이름표");
  const ids = b.templateIds ?? [];
  if (!Array.isArray(ids) || ids.length > 12) fail(400, "양식은 12개까지 실을 수 있습니다.");
  const rows = await all("SELECT id,name,kind,title,body,approvers FROM approval_templates WHERE org_id=? ORDER BY name,id", org);
  if (ids.some(id => !rows.some(row => row.id === id))) fail(404, "결재 양식을 찾을 수 없습니다.");
  const roleOf = new Map((await all("SELECT user_id,role FROM members WHERE org_id=?", org)).map(p => [p.user_id, p.role]));
  const settings = (await loadOrgSettings({ one, all, org })).settings;
  const slotOf = id => !approverRoles.includes(roleOf.get(id)) ? ""
    : id === settings.approval.headUserId || roleOf.get(id) === "admin" ? "head" : roleOf.get(id);
  const departments = b.includeDepartments
    ? (await all("SELECT name FROM departments WHERE org_id=? ORDER BY name", org)).map(d => d.name) : [];
  const file = {
    format, formatVersion: 1, label, exportedAt: now(), appVersion: "0.23.0", facilityType: settings.facilityType,
    settings: {
      modules: settings.modules, positions: settings.positions,
      docNumber: { style: settings.docNumber.style, digits: settings.docNumber.digits },
      hiddenKinds: settings.hiddenKinds, workHours: settings.workHours,
      shifts: settings.shifts, workLimit: settings.workLimit, leaveTypes: settings.leaveTypes,
      approval: { selfFinal: settings.approval.selfFinal },
    },
    departments,
    templates: rows.filter(row => ids.includes(row.id)).map(row => {
      const t = decodeTemplate(row.body);
      const slots = JSON.parse(row.approvers).map(slotOf).filter(Boolean)
        .filter((slot, i, chain) => slot !== chain[i - 1]).slice(-4);
      return {
        name: row.name, kind: row.kind, title: row.title, body: t.body,
        fields: t.fields.map(({ label, type, required, options }) => ({ label, type, required, options })),
        allowedRoles: t.allowedRoles, approverSlots: slots.length ? slots : ["head"],
      };
    }),
  };
  parseSettingsFile(file, fail); // 가져올 수 없는 파일은 내보내지 않는다.
  return file;
}

async function apply(b, file, fromPreset, ctx) {
  const { db, org, log, fail } = ctx;
  if (!Array.isArray(b.parts) || !b.parts.length || b.parts.some(part => !partNames.includes(part))) {
    fail(400, "적용할 항목을 하나 이상 골라 주세요.");
  }
  const todo = await plan(file, b.slotMap ?? {}, ctx);
  const action = fromPreset ? "설정 묶음 적용" : "설정 파일 가져오기";
  const applied = { settings: false, departments: [], templates: [] }, skipped = [];

  if (b.parts.includes("settings")) {
    if (!Number.isSafeInteger(b.version) || b.version < 0) fail(400, "설정 버전을 확인해 주세요.");
    await writeOrgSettings(ctx, { expectedVersion: b.version, next: todo.next, action, detail: file.label });
    applied.settings = true;
    skipped.push(...todo.skippedPositions);
  }
  // 부서와 양식은 관리 화면과 같은 검증·가드·활동 기록을 그대로 탄다. 하나가 거절돼도 나머지는 계속한다.
  const create = async (body, name, done) => {
    try {
      await adminSettingsAction(body, ctx);
      done.push(name);
    } catch (error) {
      if (![400, 409].includes(error.status)) throw error;
      skipped.push({ name, reason: error.message });
    }
  };
  if (b.parts.includes("departments")) {
    skipped.push(...todo.departments.skip.map(name => ({ name, reason: "같은 이름의 부서가 있습니다." })));
    for (const name of todo.departments.add) {
      await create({ action: "admin_department_create", name }, name, applied.departments);
    }
  }
  if (b.parts.includes("templates")) {
    skipped.push(...todo.templates.skip);
    for (const { item: { approverSlots, ...item }, chain } of todo.templates.add) {
      if (!chain) { skipped.push({ name: item.name, reason: noApprover }); continue; }
      await create({ action: "admin_template_create", ...item, approvers: chain }, item.name, applied.templates);
    }
  }
  // 설정을 저장했다면 그 저장이 적용 기록을 남긴다.
  if (!applied.settings) await db.batch([log(org, action, null, file.label)]);
  return { applied, skipped };
}

export async function orgPresetAction(b, ctx) {
  const { db, org, m, log, fail, result } = ctx;
  if (!["org_preset_list", "org_settings_export", "org_settings_import_preview", "org_settings_import_apply"]
    .includes(b.action)) return null;
  if (m.role !== "admin") fail(403, "기관 관리자만 설정을 변경할 수 있습니다.");

  if (b.action === "org_preset_list") {
    return result(presets.map(({ id, summary, file }) => ({ id, label: file.label, summary,
      templateNames: file.templates.map(t => t.name), modules: { ...file.settings.modules } })));
  }
  if (b.action === "org_settings_export") {
    const file = await exportFile(b, ctx);
    await db.batch([log(org, "설정 파일 내보내기", null, file.label)]);
    return result(file);
  }
  const chosen = b.presetId ? presets.find(p => p.id === b.presetId) : null;
  if (b.presetId && !chosen) fail(400, "설정 묶음을 다시 골라 주세요.");
  const file = parseSettingsFile(chosen ? chosen.file : b.file, fail);
  if (b.action === "org_settings_import_apply") return result(await apply(b, file, !!chosen, ctx));

  const todo = await plan(file, b.slotMap ?? {}, ctx);
  // 고를 후보가 있는 양식은 '추가'에 두고, 정할 방법이 없는 것만 미리 건너뛴다.
  const stuck = todo.templates.add.filter(t => !t.chain && !t.choosable);
  return result({
    changes: changes(todo.current, todo.next),
    departments: todo.departments,
    templates: {
      add: todo.templates.add.filter(t => !stuck.includes(t)).map(t => t.item.name),
      skip: [...todo.templates.skip, ...stuck.map(t => ({ name: t.item.name, reason: noApprover }))],
    },
    slots: todo.slots,
  });
}
