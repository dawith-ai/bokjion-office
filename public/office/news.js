/* 새 소식: 화면을 열어 둔 동안 1분마다 묻고, 쓰던 글을 건드리지 않게 알림 띠와 숫자만 바꾼다. */
let newsSince='',newsOrg='',newsBusy=false,newsItems=[],newsSeen=new Set();
const newsTitle=typeof document.title==='string'?document.title:'';
const newsWords={turn:'결재할 문서가 왔습니다',approved:'결재가 끝났습니다',rejected:'문서가 반려되었습니다',shared:'참조·공람 문서가 왔습니다',leave:'연차 안내가 왔습니다',announce:'새 공지가 있습니다'};
const newsDesktopKey='bokjion-desktop-news';
const newsDesktopReady=()=>typeof Notification==='function'&&window.isSecureContext;
const newsDesktopOn=()=>{try{return newsDesktopReady()&&Notification.permission==='granted'&&localStorage.getItem(newsDesktopKey)==='1'}catch{return false}};
async function newsCheck(){
 if(!org||newsBusy||busy||document.hidden&&!newsDesktopOn())return;
 if(newsOrg!==org){newsOrg=org;newsSince='';newsItems=[];newsSeen=new Set();newsPaint()}
 newsBusy=true;const forOrg=org;
 try{
  const r=await fetch('/api/office?org='+encodeURIComponent(org)+'&notices=1'+(newsSince?'&since='+encodeURIComponent(newsSince):''));
  if(!r.ok)return;const d=await r.json();if(org!==forOrg)return;
  // 저장이 늦게 끝난 소식을 놓치지 않게 10초 겹쳐 묻고, 이미 알린 것은 뺀다.
  newsSince=new Date(Date.parse(d.now)-10000).toISOString();
  const fresh=d.items.filter(x=>{const key=x.kind+x.id+x.at;if(newsSeen.has(key))return false;newsSeen.add(key);return true});
  newsCounts(d.counts);
  if(!fresh.length)return;
  // 아직 결재할 문서가 아닌데 남아 있는 알림은 새 소식으로 바꾼다.
  newsItems=[...fresh,...newsItems.filter(x=>!fresh.some(y=>y.id===x.id))].slice(0,20);newsPaint();
  if(document.hidden&&newsDesktopOn())try{new Notification('복지온',{body:newsWords[fresh[0].kind]+(fresh.length>1?' 외 '+(fresh.length-1)+'건':''),tag:'bokjion-news'})}catch{}
 }catch{}finally{newsBusy=false}
}
function newsCounts(counts){
 if(!data?.documentCounts)return;
 data.documentCounts=counts;
 for(const b of main.querySelectorAll('[data-tab="docs"]')){b.querySelector('.badge')?.remove();b.insertAdjacentHTML('beforeend',badge(counts.pending))}
 document.title=(counts.pending?'('+counts.pending+') ':'')+newsTitle;
}
function newsPaint(){
 const box=document.getElementById('news'),n=newsItems.length,x=newsItems[0];if(!box)return;
 box.innerHTML=!n?'':'<div><strong>'+newsWords[x.kind]+'</strong><span>'+esc(x.title)+(n>1?' 외 '+(n-1)+'건':'')+'</span></div><button type="button" class="primary" data-news-open>'+(n>1?'모두 보기':'열기')+'</button><button type="button" data-news-close>닫기</button>';
}
function newsOpen(){
 const items=newsItems,x=items[0];if(!x||busy||!leaveComposer())return;
 newsItems=[];newsPaint();resetComposer();serverDocList=null;detailDoc=null;docQuery='';docStatus='';
 if(items.every(y=>y.kind==='announce')){tab='board';selected='';boardSaved()}
 else if(items.length===1&&x.kind!=='leave'){tab='docs';selected=x.id}
 else if(items.every(y=>y.kind==='turn')){tab='docs';docScope='pending';selected=''}
 else{tab='home';selected=''}
 void load().then(()=>{if(items.length===1&&x.kind==='leave')void openLeaveNotice(x.id);if(items.length===1&&x.kind==='announce')void openAnnouncement(x.id);window.scrollTo?.(0,0)});
}
function newsSetting(){
 if(!newsDesktopReady())return '';
 const on=newsDesktopOn();
 return '<section class="panel"><h2>알림</h2><p class="muted">'+(on?'다른 창을 보고 있어도 결재할 문서가 오면 이 기기에 알립니다. 복지온 화면은 열어 두어야 합니다.':'다른 창을 보고 있을 때도 알림을 받을 수 있습니다. 알림에는 문서 제목이 나오지 않습니다.')+'</p><div class="actions"><button type="button" data-news-desktop>'+(on?'이 기기 알림 끄기':'이 기기에서 알림 받기')+'</button></div></section>';
}
document.addEventListener('click',async e=>{
 const d=e.target.closest('button')?.dataset;if(!d)return;
 if('newsOpen'in d)newsOpen();
 else if('newsClose'in d){newsItems=[];newsPaint()}
 else if('newsDesktop'in d){
  if(newsDesktopOn())localStorage.setItem(newsDesktopKey,'0');
  else if(await Notification.requestPermission()==='granted'){localStorage.setItem(newsDesktopKey,'1');say('이 기기에서 알림을 받습니다.')}
  else say('브라우저가 알림을 막고 있습니다. 주소창 옆 설정에서 알림을 허용한 뒤 다시 누르세요.');
  if(tab==='home')render();
 }
});
if(typeof setInterval==='function'){setInterval(newsCheck,60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void newsCheck()})}
