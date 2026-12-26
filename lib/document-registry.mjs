import {actingDeputy,deputyReadable} from './delegations.mjs';
import {certificateKinds} from './certificates.mjs';
import {documentStamps} from './stamps.mjs';
import {cooperatorsOf} from './approval-lines.mjs';
import {letterClerk,moneyKindSql,resolutionApprover} from './document-kinds.mjs';
// All submitted document kinds share a single per-organization, KST-year registry.
// Numbers are assigned by the database trigger; drafts are stored separately.
// The one definition of who may read a submitted document (alias d). Attachments
// mirror it in SQL with a live role lookup; keep both in step.
export const documentReadable=`(d.author_id=? OR ?='admin' OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?)
 OR EXISTS(SELECT 1 FROM document_shares s WHERE s.org_id=d.org_id AND s.doc_id=d.id AND s.user_id=?)
 OR ${deputyReadable} OR (${moneyKindSql} AND d.status='approved' AND ?='finance') OR ${resolutionApprover} OR ${letterClerk})`;
export const readerArgs=(user,m)=>[user.id,m.role,user.id,user.id,user.id,user.id,m.role,user.id,user.id,user.id,user.id];
// 내 차례이거나, 자리를 비운 결재자를 대신해 지금 결재할 수 있는 문서. Binds: user, user.
export const myTurn=`(d.status='pending' AND (json_extract(d.approvers,'$['||d.step||']')=? OR ${actingDeputy}))`;

export async function visibleDocuments({all,org,m,user},filter={}) {
  const {scope='all',query='',status='',page=0,id=''}=filter;
  const paged=page>0;const clauses=[],args=[];
  if(id){clauses.push('d.id=?');args.push(id)}
  if(scope==='pending'){clauses.push(myTurn);args.push(user.id,user.id)}
  if(scope==='mine'||scope==='mine_pending'){clauses.push('d.author_id=?');args.push(user.id);if(scope==='mine_pending')clauses.push("d.status='pending'")}
  if(scope==='decided'){clauses.push("EXISTS(SELECT 1 FROM audit da WHERE da.org_id=d.org_id AND da.document_id=d.id AND da.actor_id=? AND da.action IN ('결재 승인','전결 승인','대결 승인','결재 반려','대결 반려'))");args.push(user.id)}
  if(scope==='shared')clauses.push('mine.user_id IS NOT NULL');
  if(scope==='shared_unread')clauses.push('mine.user_id IS NOT NULL AND mine.read_at IS NULL');
  if(status){clauses.push('d.status=?');args.push(status)}
  if(query){clauses.push("instr(lower(d.title||' '||d.kind||' '||coalesce((SELECT name FROM members a WHERE a.org_id=d.org_id AND a.user_id=d.author_id),'')||' '||coalesce(printf('%04d-%06d',r.year,r.sequence),'')),lower(?))>0");args.push(query)}
  const extra=clauses.length?' AND '+clauses.join(' AND '):'';
  const docs=await all(
    `SELECT d.*,CASE WHEN r.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',r.year,r.sequence) END AS registration_number,
            r.registered_at,r.source AS registration_source,
            mine.kind AS share_kind,mine.read_at AS share_read_at,
            ${cooperatorsOf('d')},
            ${actingDeputy} AS acting
     FROM documents d LEFT JOIN document_registrations r ON r.doc_id=d.id AND r.org_id=d.org_id
     LEFT JOIN document_shares mine ON mine.org_id=d.org_id AND mine.doc_id=d.id AND mine.user_id=?
     WHERE d.org_id=? AND ${documentReadable}

     ${extra} ORDER BY d.updated_at DESC,d.id LIMIT ? OFFSET ?`,user.id,user.id,org,...readerArgs(user,m),...args,id?1:paged?51:200,paged?(page-1)*50:0,
  );
  // D1 supports 100 bound variables per statement. Chunk visible IDs and cap history
  // rows per document; no history from documents outside the authorised result set.
  const chunks=[];
  for(let i=0;i<docs.length;i+=80)chunks.push(docs.slice(i,i+80).map(d=>d.id));
  const history=new Map(docs.map(d=>[d.id,[]]));
  const groups=await Promise.all(chunks.map(ids=>all(
    `SELECT document_id,actor_id,action,detail,created_at FROM (
      SELECT a.rowid AS event_order,a.document_id,a.actor_id,a.action,a.detail,a.created_at,
        ROW_NUMBER() OVER(PARTITION BY a.document_id ORDER BY a.created_at DESC,a.rowid DESC) AS r
      FROM audit a WHERE a.org_id=? AND a.document_id IN (${ids.map(()=>'?').join(',')})
        AND EXISTS(SELECT 1 FROM documents d WHERE d.org_id=a.org_id AND d.id=a.document_id
          AND ${documentReadable})
    ) WHERE r<=100 ORDER BY created_at,event_order`,org,...ids,...readerArgs(user,m)
  )));
  for(const row of groups.flat()){
    const {document_id,...event}=row;
    history.get(document_id)?.push(event);
  }
  return docs.map(d=>({...d,approvers:JSON.parse(d.approvers),cooperators:JSON.parse(d.cooperators),history:history.get(d.id)}));
}

export async function registryAction(b,ctx){
 const {fail,result,required}=ctx;
 if(b.action==='document_detail'){
  const id=required(b.id,80,'문서 ID');const rows=await visibleDocuments(ctx,{id});
  if(!rows.length)fail(404,'문서를 찾을 수 없습니다.');
  const d=rows[0];
  d.stamps=await documentStamps(ctx,d);
  if(['공문','공문 접수'].includes(d.kind))d.letter=await ctx.one('SELECT l.sender,l.sender_no,l.received_on,l.due_on,l.handler_id,l.done_at,l.done_by,l.done_note,s.sent_on,s.receiver,s.method,s.note,s.actor_id FROM (SELECT ? org_id,? doc_id) x LEFT JOIN received_letters l ON l.org_id=x.org_id AND l.doc_id=x.doc_id LEFT JOIN sent_letters s ON s.org_id=x.org_id AND s.doc_id=x.doc_id',ctx.org,d.id);
  if(d.kind==='지출 결의')d.basis_doc=(await ctx.one(`SELECT d.id doc_id FROM resolutions r JOIN expenses e ON e.org_id=r.org_id AND e.id=r.expense_id JOIN documents d ON d.org_id=e.org_id AND d.id=e.doc_id
    WHERE r.org_id=? AND r.doc_id=? AND ${documentReadable}`,ctx.org,d.id,...readerArgs(ctx.user,ctx.m)))?.doc_id??null;
  if(['공문',...certificateKinds].includes(d.kind)&&d.status==='approved')d.seal=(await ctx.one('SELECT seal FROM org_settings WHERE org_id=?',ctx.org))?.seal??null;
  return result({document:d});
 }
 if(b.action!=='document_search')return null;
 const scope=b.scope||'all',status=b.status||'',query=b.query===undefined?'':typeof b.query==='string'?b.query.trim():null,page=b.page||1;
 if(!['all','pending','mine','mine_pending','decided','shared','shared_unread'].includes(scope)||!['','pending','approved','rejected','withdrawn'].includes(status)||query===null||query.length>150||!Number.isInteger(page)||page<1||page>10000)fail(400,'문서 조회 조건을 확인해 주세요.');
 const rows=await visibleDocuments(ctx,{scope,status,query,page});
 return result({rows:rows.slice(0,50),page,hasMore:rows.length>50});
}
export async function registryCounts({one,org,m,user}){
 return await one(`SELECT count(*) total,
 coalesce(sum(CASE WHEN ${myTurn} THEN 1 ELSE 0 END),0) pending,
 coalesce(sum(CASE WHEN d.author_id=? AND d.status='pending' THEN 1 ELSE 0 END),0) mine_pending,
 coalesce(sum(CASE WHEN EXISTS(SELECT 1 FROM document_shares u WHERE u.org_id=d.org_id AND u.doc_id=d.id AND u.user_id=? AND u.read_at IS NULL) THEN 1 ELSE 0 END),0) shared_unread
 FROM documents d WHERE d.org_id=? AND ${documentReadable}`,user.id,user.id,user.id,user.id,org,...readerArgs(user,m));
}
