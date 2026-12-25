import { deputyReadable } from './delegations.mjs';
// Attachments are never interpreted or served inline. Files are stored in the database
// to keep ownership, retention, and promotion checks in the same atomic transaction.
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
// Each chunk becomes ~700KB of base64, well under D1's 2MB value limit.
const CHUNK_BYTES = 512 * 1024;
const tooLarge = '파일당 최대 5MB입니다.';
const types = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', txt: 'text/plain', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  hwp: 'application/x-hwp', hwpx: 'application/zip',
};
const metadata = 'id,filename,size,mime,created_at';
const memberExists = 'EXISTS(SELECT 1 FROM members WHERE org_id=? AND user_id=? AND role<>\'retired\')';
const draftExists = 'EXISTS(SELECT 1 FROM document_drafts WHERE org_id=? AND id=? AND author_id=?)';
// Must grant exactly what documentReadable in document-registry.mjs grants.
const readable = '(' + draftExists + ' OR EXISTS(SELECT 1 FROM documents d WHERE d.org_id=? AND d.id=? AND (d.author_id=? OR EXISTS(SELECT 1 FROM members WHERE org_id=d.org_id AND user_id=? AND role=\'admin\') OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?) OR EXISTS(SELECT 1 FROM document_shares s WHERE s.org_id=d.org_id AND s.doc_id=d.id AND s.user_id=?) OR ' + deputyReadable + ')))';
const signature = (bytes, expected, at = 0) => expected.every((b, i) => bytes[at + i] === b);
const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));

function validateName(input, fail) {
  if (typeof input !== 'string') fail(400, '파일 이름을 확인해 주세요.');
  const name = input.normalize('NFC').trim();
  if (!name || name.length > 150 || !/^[\p{L}\p{N} ._()\[\]-]+$/u.test(name) || name.startsWith('.') || /\.\./.test(name)) {
    fail(400, '파일 이름에는 문자, 숫자, 공백 및 괄호·점·밑줄·하이픈만 사용할 수 있습니다.');
  }
  const ext = name.split('.').pop().toLowerCase();
  if (!name.includes('.') || !Object.hasOwn(types, ext)) fail(415, '지원하지 않는 파일 종류입니다.');
  return { name, ext, mime: types[ext] };
}

// Basic ZIP central-directory verification for document packages. Never decompress
// uploaded files on the server; reject executable entries and macro-enabled packages.
function officePackage(bytes, ext) {
  if (!signature(bytes, [80,75,3,4]) || bytes.length < 22) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  while (end >= min && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < min || end + 22 + view.getUint16(end + 20, true) !== bytes.length) return false;
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) return false;
  const count = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  let offset = view.getUint32(end + 16, true);
  if (!count || count > 1000 || view.getUint16(end + 8, true) !== count || offset + centralSize !== end) return false;
  const files = new Set();
  const decode = new TextDecoder('utf-8', { fatal: true });
  try {
    for (let i = 0; i < count; i++) {
      if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) return false;
      const flags = view.getUint16(offset + 8, true);
      if (flags & 1) return false;
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const stop = offset + 46 + nameLength + extraLength + commentLength;
      if (!nameLength || stop > end) return false;
      const name = decode.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
      if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || /[\x00-\x1f]/.test(name)
        || /(?:vbaproject|vbadata|activex|embeddings)\b/i.test(name)
        || /\.(?:exe|dll|com|msi|bat|cmd|ps1|vbs|js|jse|hta|scr|jar|lnk|app|sh|html?|bin)$/i.test(name)) return false;
      files.add(name);
      offset = stop;
    }
  } catch { return false; }
  if (offset !== end) return false;
  if (ext === 'hwpx') return files.has('mimetype') && files.has('Contents/content.hpf') && files.has('Contents/section0.xml');
  return files.has('[Content_Types].xml') && files.has('_rels/.rels')
    && files.has(ext === 'docx' ? 'word/document.xml' : 'xl/workbook.xml');
}

function validateContent(bytes, ext, fail) {
  let valid;
  switch (ext) {
    case 'pdf': valid = ascii(bytes, 0, 5) === '%PDF-'; break;
    case 'png': valid = signature(bytes, [137,80,78,71,13,10,26,10]); break;
    case 'jpg': case 'jpeg': valid = signature(bytes, [255,216,255]); break;
    case 'webp': valid = ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP'; break;
    case 'hwp': valid = signature(bytes, [208,207,17,224,161,177,26,225]) && new TextDecoder().decode(bytes).includes('HWP Document File'); break;
    case 'docx': case 'xlsx': case 'hwpx': valid = officePackage(bytes, ext); break;
    case 'txt': case 'csv':
      try { valid = !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
      catch { valid = false; }
      break;
    default: valid = false;
  }
  if (!valid) fail(415, '파일 이름과 형식이 일치하지 않거나 안전한 첨부 형식이 아닙니다.');
}

async function readUpload(req, fail) {
  const length = req.headers.get('content-length');
  if (length && Number(length) > MAX_ATTACHMENT_BYTES) fail(413, tooLarge);
  const reader = req.body?.getReader();
  if (!reader) fail(400, '파일을 선택해 주세요.');
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_ATTACHMENT_BYTES) { await reader.cancel(); fail(413, tooLarge); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  if (!total) fail(400, '빈 파일은 첨부할 수 없습니다.');
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

export function encode(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}
const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
// Rows written before v0.18 keep base64 inline; newer rows have content='' and chunks.
// Callers must already have authorised access to the row.
export async function attachmentBytes({ all }, org, row) {
  if (row.content !== '') return decode(row.content);
  const chunks = await all('SELECT content FROM document_attachment_chunks WHERE attachment_id=? AND org_id=? ORDER BY seq', row.id, org);
  const bytes = new Uint8Array(row.size);
  let offset = 0;
  for (const chunk of chunks) {
    const part = decode(chunk.content);
    if (offset + part.length > bytes.length) throw Error('attachment chunks exceed recorded size');
    bytes.set(part, offset);
    offset += part.length;
  }
  if (offset !== bytes.length) throw Error('attachment chunks are incomplete');
  return bytes;
}
const disposition = filename => "attachment; filename=\"attachment." + filename.split('.').pop().toLowerCase() + "\"; filename*=UTF-8''" + encodeURIComponent(filename).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export async function processAttachment(req, url, { q, one, all, db, org, user, fail, required, result, uuid, now }) {
  const action = url.searchParams.get('attachment');
  if (!['list','download','upload','delete'].includes(action)) fail(400, '지원하지 않는 첨부 기능입니다.');
  const write = ['upload','delete'].includes(action);
  if (req.method !== (write ? 'POST' : 'GET')) fail(405, '지원하지 않는 요청입니다.');
  if (write) {
    const contentType = req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (req.headers.get('origin') !== url.origin || contentType !== (action === 'upload' ? 'application/octet-stream' : 'application/json')) fail(403, '요청 출처를 확인해 주세요.');
  }
  const doc = required(url.searchParams.get('document'), 80, '문서 번호');
  const memberScope = [org,user.id];
  const draftScope = [org,doc,user.id];
  const readScope = [...draftScope, org,doc,user.id,user.id,user.id,user.id,user.id,user.id];
  const id = ['download','delete'].includes(action) ? required(url.searchParams.get('id'), 80, '첨부파일 번호') : null;
  if (!await one('SELECT 1 WHERE ' + memberExists + ' AND ' + (write ? draftExists : readable), ...memberScope, ...(write ? draftScope : readScope))) fail(404, '문서를 찾을 수 없습니다.');
  if (action === 'list') {
    return result({ attachments: await all('SELECT ' + metadata + ' FROM document_attachments WHERE org_id=? AND doc_id=? AND ' + memberExists + ' AND ' + readable + ' ORDER BY created_at,id', org,doc,...memberScope,...readScope) });
  }
  if (action === 'download') {
    const row = await one('SELECT id,filename,content,size FROM document_attachments WHERE org_id=? AND doc_id=? AND id=? AND ' + memberExists + ' AND ' + readable, org,doc,id,...memberScope,...readScope);
    if (!row) fail(404, '첨부파일을 찾을 수 없습니다.');
    return new Response(await attachmentBytes({all},org,row), { headers: {
      'Content-Type': 'application/octet-stream', 'Content-Disposition': disposition(row.filename),
      'Content-Length': String(row.size), 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
    } });
  }
  if (action === 'delete') {
    const deleted = await q('DELETE FROM document_attachments WHERE org_id=? AND doc_id=? AND id=? AND ' + memberExists + ' AND ' + draftExists, org,doc,id,...memberScope,...draftScope).run();
    if (!deleted.meta.changes) fail(409, '문서 또는 첨부파일이 변경되었습니다. 다시 확인해 주세요.');
    return result({ok:true});
  }
  const {name:filename,ext,mime} = validateName(url.searchParams.get('filename'), fail);
  const bytes = await readUpload(req,fail);
  validateContent(bytes,ext,fail);
  const attachment = {id:uuid(),filename,size:bytes.length,mime,created_at:now()};
  const chunks = [];
  for (let at = 0; at < bytes.length; at += CHUNK_BYTES) chunks.push(encode(bytes.subarray(at, at + CHUNK_BYTES)));
  // One transaction, so a file is never listed without its bytes. A 5MB file sends about
  // 7MB of base64 in this batch: every statement is within D1's per-value limit, but a hosted
  // D1 deployment must confirm the combined payload is accepted (self-hosted SQLite is fine).
  const [inserted] = await db.batch([
    q('INSERT INTO document_attachments(id,org_id,doc_id,filename,size,mime,content,created_at) SELECT ?,?,?,?,?,?,\'\',? WHERE ' + memberExists + ' AND ' + draftExists
      + ' AND (SELECT COUNT(*) FROM document_attachments WHERE org_id=? AND doc_id=?) < ?'
      + ' AND (SELECT COALESCE(SUM(size),0) FROM document_attachments WHERE org_id=? AND doc_id=?) + ? <= ?',
    attachment.id,org,doc,filename,attachment.size,mime,attachment.created_at,...memberScope,...draftScope,org,doc,MAX_ATTACHMENTS,org,doc,attachment.size,MAX_TOTAL_BYTES),
    ...chunks.map((content, seq) => q('INSERT INTO document_attachment_chunks(attachment_id,org_id,seq,content) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM document_attachments WHERE id=? AND org_id=?)', attachment.id,org,seq,content,attachment.id,org)),
  ]);
  if (!inserted.meta.changes) fail(409, '첨부파일은 최대 10개, 합계 20MB까지입니다. 문서가 변경되지 않았는지도 확인해 주세요.');
  return result({attachment},201);
}
