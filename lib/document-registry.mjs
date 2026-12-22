// All submitted document kinds share a single per-organization, KST-year registry.
// Numbers are assigned by the database trigger; drafts are stored separately.
export async function visibleDocuments({all,org,m,user},filter={}) {
  const {scope='all',query='',status='',page=0,id=''}=filter;
  const paged=page>0;const clauses=[],args=[];
  if(id){clauses.push('d.id=?');args.push(id)}
  if(scope==='pending'){clauses.push("d.status='pending' AND json_extract(d.approvers,'$['||d.step||']')=?");args.push(user.id)}
  if(scope==='mine'||scope==='mine_pending'){clauses.push('d.author_id=?');args.push(user.id);if(scope==='mine_pending')clauses.push("d.status='pending'")}
  if(status){clauses.push('d.status=?');args.push(status)}
  if(query){clauses.push("instr(lower(d.title||' '||d.kind||' '||coalesce((SELECT name FROM members a WHERE a.org_id=d.org_id AND a.user_id=d.author_id),'')||' '||coalesce(printf('%04d-%06d',r.year,r.sequence),'')),lower(?))>0");args.push(query)}
  const extra=clauses.length?' AND '+clauses.join(' AND '):'';
  const docs=await all(
    `SELECT d.*,CASE WHEN r.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',r.year,r.sequence) END AS registration_number,
            r.registered_at,r.source AS registration_source
     FROM documents d LEFT JOIN document_registrations r ON r.doc_id=d.id AND r.org_id=d.org_id
     WHERE d.org_id=? AND (d.author_id=? OR ?='admin' OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?))

     ${extra} ORDER BY d.updated_at DESC,d.id LIMIT ? OFFSET ?`,org,user.id,m.role,user.id,...args,id?1:paged?51:200,paged?(page-1)*50:0,
  );
  // D1 supports 100 bound variables per statement. Chunk visible IDs and cap history
  // rows per document; no history from documents outside the authorised result set.
  const chunks=[];
  for(let i=0;i<docs.length;i+=90)chunks.push(docs.slice(i,i+90).map(d=>d.id));
  const history=new Map(docs.map(d=>[d.id,[]]));
  const groups=await Promise.all(chunks.map(ids=>all(
    `SELECT document_id,actor_id,action,detail,created_at FROM (
      SELECT a.rowid AS event_order,a.document_id,a.actor_id,a.action,a.detail,a.created_at,
        ROW_NUMBER() OVER(PARTITION BY a.document_id ORDER BY a.created_at DESC,a.rowid DESC) AS r
      FROM audit a WHERE a.org_id=? AND a.document_id IN (${ids.map(()=>'?').join(',')})
        AND EXISTS(SELECT 1 FROM documents d WHERE d.org_id=a.org_id AND d.id=a.document_id
          AND (d.author_id=? OR ?='admin' OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?)))
    ) WHERE r<=100 ORDER BY created_at,event_order`,org,...ids,user.id,m.role,user.id
  )));
  for(const row of groups.flat()){
    const {document_id,...event}=row;
    history.get(document_id)?.push(event);
  }
  return docs.map(d=>({...d,approvers:JSON.parse(d.approvers),history:history.get(d.id)}));
}

export async function registryAction(b,ctx){
 const {fail,result,required}=ctx;
 if(b.action==='document_detail'){
  const id=required(b.id,80,'문서 ID');const rows=await visibleDocuments(ctx,{id});
  if(!rows.length)fail(404,'문서를 찾을 수 없습니다.');
  return result({document:rows[0]});
 }
 if(b.action!=='document_search')return null;
 const scope=b.scope||'all',status=b.status||'',query=b.query===undefined?'':typeof b.query==='string'?b.query.trim():null,page=b.page||1;
 if(!['all','pending','mine','mine_pending'].includes(scope)||!['','pending','approved','rejected','withdrawn'].includes(status)||query===null||query.length>150||!Number.isInteger(page)||page<1||page>10000)fail(400,'문서 조회 조건을 확인해 주세요.');
 const rows=await visibleDocuments(ctx,{scope,status,query,page});
 return result({rows:rows.slice(0,50),page,hasMore:rows.length>50});
}
export async function registryCounts({one,org,m,user}){
 return await one(`SELECT count(*) total,
 coalesce(sum(CASE WHEN d.status='pending' AND json_extract(d.approvers,'$['||d.step||']')=? THEN 1 ELSE 0 END),0) pending,
 coalesce(sum(CASE WHEN d.author_id=? AND d.status='pending' THEN 1 ELSE 0 END),0) mine_pending
 FROM documents d WHERE d.org_id=? AND (d.author_id=? OR ?='admin' OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?))`,user.id,user.id,org,user.id,m.role,user.id);
}
