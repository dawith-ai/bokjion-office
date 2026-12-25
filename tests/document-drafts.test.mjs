import assert from "node:assert/strict";
import { test } from "node:test";
import { processOffice } from "../lib/office.mjs";
import { officeAdapter, openDatabase } from "../selfhost/database.mjs";

const endpoint = "https://test.local/api/office";

test("general drafts stay private and enter approval only after a versioned submission", async t => {
  const sqlite = openDatabase(":memory:");
  t.after(() => sqlite.close());
  const db = officeAdapter(sqlite);
  const transact = db.batch;
  let beforeBatch;
  db.batch = statements => {
    if (beforeBatch) {
      const callback = beforeBatch;
      beforeBatch = undefined;
      callback();
    }
    return transact(statements);
  };
  const user = id => ({ id, email: id + "@test.local", name: id });
  const request = (id, org, body) => {
    const url = new URL(endpoint);
    if (org) url.searchParams.set("org", org);
    return processOffice(new Request(url, body ? {
      method: "POST",
      headers: { origin: url.origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    } : {}), db, user(id));
  };
  const call = async (id, org, body, expected = 200) => {
    const response = await request(id, org, body);
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  };

  const { id: org } = await call("admin", "", { action: "create_org", name: "기관" }, 201);
  const { id: otherOrg } = await call("author", "", { action: "create_org", name: "두 번째 기관" }, 201);
  for (const [id, role] of [["author", "staff"], ["reviewer", "manager"]]) {
    await call("admin", org, { action: "invite", email: user(id).email, role });
    await call(id, org, { action: "join" });
  }

  const { id, draft } = await call("author", org, { action: "create_draft", kind: "회의록" }, 201);
  assert.equal(draft.status, "draft");
  assert.equal(draft.version, 1);
  assert.equal(draft.title, "");
  assert.deepEqual(draft.approvers, []);
  assert.deepEqual((await call("author", org)).drafts, [draft]);
  await call("author", org, { action: "submit_draft", id, version: 1 }, 400);
  await call("author", org, { action: "create_draft", kind: "지출 결의" }, 400);
  await call("author", org, { action: "create_doc", title: "제목", body: "본문", kind: "지출 결의", approvers: ["reviewer"] }, 400);

  sqlite.prepare("UPDATE document_drafts SET created_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(id);
  const content = { title: "회의록", body: "DWDOC1:비공개", approvers: ["reviewer"] };
  const { version } = await call("author", org, { action: "update_draft", id, version: 1, ...content });
  assert.equal(version, 2);
  assert.deepEqual((await call("author", org)).documents, []);
  for (const [actor, workspace] of [["admin", org], ["reviewer", org], ["author", otherOrg]]) {
    assert.deepEqual((await call(actor, workspace)).drafts, []);
    for (const action of ["update_draft", "delete_draft", "submit_draft", "approve"]) {
      await call(actor, workspace, { action, id, version }, 404);
    }
  }
  const backup = await call("admin", org, { action: "backup_export" });
  assert.equal(JSON.stringify(backup).includes("비공개"), false);
  assert.equal(backup.tables.audit.some(entry => entry.document_id === id), false);

  for (const action of ["update_draft", "delete_draft", "submit_draft"]) {
    await call("author", org, { action, id, version: 1 }, 409);
  }
  const concurrentEdits = await Promise.all([
    request("author", org, { action: "update_draft", id, version: 2, title: "편집 1" }),
    request("author", org, { action: "update_draft", id, version: 2, title: "편집 2" }),
  ]);
  assert.deepEqual(concurrentEdits.map(response => response.status).sort(), [200, 409]);
  assert.equal((await call("author", org)).drafts[0].version, 3);

  beforeBatch = () => {
    sqlite.prepare("UPDATE members SET role='staff' WHERE org_id=? AND user_id='reviewer'").run(org);
  };
  const blocked = await call("author", org, { action: "submit_draft", id, version: 3 }, 409);
  assert.match(blocked.error, /결재자 권한/);
  assert.equal((await call("author", org)).drafts[0].version, 3);
  assert.deepEqual((await call("admin", org)).documents, []);
  await call("author", org, { action: "submit_draft", id, version: 3 }, 400);
  sqlite.prepare("UPDATE members SET role='manager' WHERE org_id=? AND user_id='reviewer'").run(org);

  const submitted = await call("author", org, { action: "submit_draft", id, version: 3 });
  assert.deepEqual(submitted, { ok: true, id, version: 4 });
  assert.deepEqual((await call("author", org)).drafts, []);
  const [document] = (await call("reviewer", org)).documents;
  assert.equal(document.id, id);
  assert.equal(document.body, content.body);
  assert.equal(document.kind, "회의록");
  assert.notEqual(document.created_at.slice(0, 4), "2020");
  assert.equal(document.status, "pending");
  assert.deepEqual(document.approvers, ["reviewer"]);
  await call("author", org, { action: "submit_draft", id, version: 3 }, 404);
  await call("reviewer", org, { action: "approve", id, version: 4 });
  const { documents, audit } = await call("admin", org);
  assert.equal(documents[0].status, "approved");
  assert.equal(audit.filter(entry => entry.document_id === id && entry.action === "문서 상신").length, 1);

  const disposable = await call("author", org, { action: "create_draft" }, 201);
  await call("author", org, { action: "delete_draft", id: disposable.id, version: disposable.version });
  assert.deepEqual((await call("author", org)).drafts, []);
  assert.equal((await call("admin", org)).documents.length, 1);
});
