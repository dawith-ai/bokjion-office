// All submitted document kinds share a single per-organization, KST-year registry.
// Numbers are assigned by the database trigger; drafts are stored separately.
export async function visibleDocuments({all,org,m,user}) {
  const docs=await all(
    `SELECT d.*,CASE WHEN r.doc_id IS NULL THEN NULL ELSE printf('%04d-%06d',r.year,r.sequence) END AS registration_number,
            r.registered_at,r.source AS registration_source
     FROM documents d LEFT JOIN document_registrations r ON r.doc_id=d.id AND r.org_id=d.org_id
     WHERE d.org_id=? AND (d.author_id=? OR ?='admin' OR EXISTS(SELECT 1 FROM json_each(d.approvers) WHERE value=?))
     ORDER BY d.updated_at DESC,d.id LIMIT 200`,org,user.id,m.role,user.id,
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
