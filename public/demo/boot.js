/* 체험판: 실제 업무 화면과 업무 규칙을 그대로 쓰되, 서버 대신 브라우저 안의 SQLite로 처리한다. */
(()=>{
 const nativeFetch=window.fetch.bind(window);
 const backend=import('/demo/backend.mjs').then(m=>m.start());
 window.fetch=(input,options)=>{
  const url=new URL(typeof input==='string'?input:input.url,location.href);
  if(url.origin!==location.origin)return nativeFetch(input,options);
  if(url.pathname==='/api/office')return backend.then(b=>b.handle(url,options));
  if(url.pathname.startsWith('/auth/'))return Promise.resolve(new Response('',{status:404}));
  return nativeFetch(input,options);
 };
 // 첨부 내려받기는 링크 이동이라 fetch를 거치지 않는다.
 document.addEventListener('click',async e=>{
  const a=e.target.closest?.('a[href^="/api/office"]');if(!a)return;
  e.preventDefault();const r=await window.fetch(a.getAttribute('href'));if(!r.ok)return;
  const link=document.createElement('a');link.href=URL.createObjectURL(await r.blob());link.download=a.textContent;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
 },true);
 document.addEventListener('DOMContentLoaded',async()=>{
  const bar=document.createElement('div');bar.className='demo-bar';
  bar.innerHTML='<span>체험판입니다. 입력한 내용은 이 브라우저에만 저장됩니다.</span><label>보는 사람 <select aria-label="체험할 직원"></select></label><button type="button">처음 상태로</button>';
  document.querySelector('header').before(bar);
  const select=bar.querySelector('select');
  try{
   const b=await backend;
   select.innerHTML=b.people.map(p=>'<option value="'+p.id+'"'+(p.id===b.current()?' selected':'')+'>'+p.name+' · '+p.job+'</option>').join('');
   select.addEventListener('change',()=>{b.become(select.value);location.reload()});
   bar.querySelector('button').addEventListener('click',async()=>{if(confirm('체험 중 입력한 내용을 지우고 처음 상태로 돌릴까요?')){await b.reset();location.reload()}});
  }catch(error){console.error(error);bar.querySelector('span').textContent='이 브라우저에서는 체험판을 열 수 없습니다. 최신 크롬·엣지·사파리에서 다시 열어 주세요.'}
 });
})();
