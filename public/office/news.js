/* 새 소식: 화면을 열어 둔 동안 1분마다 묻고, 쓰던 글을 건드리지 않게 알림 띠와 숫자만 바꾼다. */
let newsSince='',newsOrg='',newsBusy=false,newsItems=[],newsSeen=new Set();
const newsTitle=typeof document.title==='string'?document.title:'';
const newsWords={turn:'결재할 문서가 왔습니다',approved:'결재가 끝났습니다',rejected:'문서가 반려되었습니다',shared:'참조·공람 문서가 왔습니다',leave:'연차 안내가 왔습니다',announce:'새 공지가 있습니다',pay:'급여명세서가 나왔습니다'};
// 켜짐은 사람마다 따로 둔다. 같은 컴퓨터에 다른 사람이 로그인해도 그 사람 알림이 저절로 켜지지 않는다.
const newsDesktopKey=()=>'bokjion-desktop-news:'+data?.user?.id;
const newsDesktopReady=()=>typeof Notification==='function'&&window.isSecureContext;
const newsDesktopOn=()=>{try{return newsDesktopReady()&&Notification.permission==='granted'&&localStorage.getItem(newsDesktopKey())==='1'}catch{return false}};
// 화면을 닫아도 오는 알림(Web Push). HTTPS로 연 자체 설치 서버에서만 된다. pushKey는 서버의 공개 열쇠이고, 없으면 화면을 열어 둔 동안만 알린다.
let pushKey='',pushOn=false,pushNext=0;
const pushReady=()=>newsDesktopReady()&&!!navigator.serviceWorker&&typeof PushManager==='function';
const pushPost=async body=>{const r=await fetch('/auth/push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw new Error((await r.json().catch(()=>({}))).error||'알림을 등록하지 못했습니다.')};
const pushBytes=x=>Uint8Array.from(atob(x.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
async function pushStart(){
 await navigator.serviceWorker.register('/office/push-worker.js',{scope:'/office/'});
 const worker=await navigator.serviceWorker.ready;let device=await worker.pushManager.getSubscription();
 // 서버를 옮겨 열쇠가 바뀌었으면 예전 등록으로는 알림이 오지 않는다.
 const old=device?.options?.applicationServerKey,key=pushBytes(pushKey);
 if(old&&String(new Uint8Array(old))!==String(key)){await device.unsubscribe();device=null}
 device||=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
 await pushPost({user:data.user.id,device:device.toJSON()});pushOn=true;
}
async function pushStop(){
 pushOn=false;const worker=await navigator.serviceWorker.getRegistration('/office/'),device=await worker?.pushManager.getSubscription();
 if(device){await pushPost({remove:device.endpoint}).catch(()=>{});await device.unsubscribe()}
}
// 켜 둔 기기는 화면을 열 때와 하루에 한 번 다시 등록해 로그인과 맞춘다. 연결이 안 됐으면 10분 뒤에 다시 한다.
async function pushCheck(){
 if(!data?.user?.id||Date.now()<pushNext||!pushReady())return;pushNext=Date.now()+86400000;
 try{
  const r=await fetch('/auth/push');if(r.status>=500)throw new Error();if(!r.ok||!/json/.test(r.headers.get('content-type')||''))return;
  // 켜지 않은 사람이 쓰는 기기에 앞사람의 등록이 남아 있으면 지운다.
  pushKey=(await r.json()).key||'';if(pushKey)await(newsDesktopOn()?pushStart():pushStop());
 }catch{pushOn=false;pushNext=Date.now()+600000}
 if(org&&tab==='home'&&!busy){const box=main.querySelector('[data-news-setting]');if(box)box.outerHTML=newsSetting()}
}
async function newsCheck(){
 void pushCheck();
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
  if(document.hidden&&newsDesktopOn()&&!pushOn)try{new Notification('복지온',{body:newsWords[fresh[0].kind]+(fresh.length>1?' 외 '+(fresh.length-1)+'건':''),tag:'bokjion-news'})}catch{}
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
// 알림을 누르지 않고 그 문서를 직접 열었으면 알림 띠를 거둔다.
function newsRead(id){const left=newsItems.filter(x=>x.id!==id);if(left.length!==newsItems.length){newsItems=left;newsPaint()}}
function newsOpen(){
 const items=newsItems,x=items[0];if(!x||busy||!leaveComposer())return;
 newsItems=[];newsPaint();resetComposer();serverDocList=null;detailDoc=null;docQuery='';docStatus='';
 if(items.every(y=>y.kind==='announce')){tab='board';selected='';boardSaved()}
 else if(items.every(y=>y.kind==='pay')){tab='payroll';selected=''}
 else if(items.length===1&&x.kind!=='leave'){tab='docs';selected=x.id}
 else if(items.every(y=>y.kind==='turn')){tab='docs';docScope='pending';selected=''}
 else{tab='home';selected=''}
 void load().then(()=>{if(items.length===1&&x.kind==='leave')void openLeaveNotice(x.id);if(items.length===1&&x.kind==='announce')void openAnnouncement(x.id);window.scrollTo?.(0,0)});
}
function newsSetting(){
 // 아이폰은 홈 화면에 추가한 뒤에만 알림을 켤 수 있다.
 if(!newsDesktopReady())return typeof navigator==='object'&&/iPhone|iPad/.test(navigator.userAgent||'')&&window.isSecureContext?'<section class="panel"><h2>알림</h2><p class="muted">아이폰에서 알림을 받으려면 사파리의 공유 단추에서 "홈 화면에 추가"를 누르고, 새로 생긴 복지온을 열어 이 자리에서 켜세요.</p></section>':'';
 const on=newsDesktopOn();
 return '<section class="panel" data-news-setting><h2>알림</h2><p class="muted">'+(pushKey?(on?pushOn?'복지온을 닫아도 새 소식을 이 기기에 알립니다. 로그아웃하면 멈춥니다.':'알림을 이 기기에 등록하지 못했습니다. 껐다가 다시 켜 보세요.':'복지온을 닫아도 결재할 문서나 공지가 오면 알려 드립니다. 알림에는 문서 제목이 나오지 않습니다. 여럿이 쓰는 기기에서는 켜지 마세요.'):on?'다른 창을 보고 있어도 결재할 문서가 오면 이 기기에 알립니다. 복지온 화면은 열어 두어야 합니다.':'다른 창을 보고 있을 때도 알림을 받을 수 있습니다. 알림에는 문서 제목이 나오지 않습니다.')+'</p><div class="actions"><button type="button" data-news-desktop>'+(on?'이 기기 알림 끄기':'이 기기에서 알림 받기')+'</button></div></section>';
}
document.addEventListener('click',async e=>{
 // 로그인 시간이 지난 화면에서 로그아웃하면 서버가 어느 기기인지 모른다. 이 기기에서 먼저 끈다.
 const out=e.target.closest('#logout');if(out&&pushReady()){e.preventDefault();await Promise.race([pushStop().catch(()=>{}),new Promise(go=>setTimeout(go,3000))]);location.href=out.href;return}
 const d=e.target.closest('button')?.dataset;if(!d)return;
 if('newsOpen'in d)newsOpen();
 else if('newsClose'in d){newsItems=[];newsPaint()}
 else if('newsDesktop'in d){
  if(newsDesktopOn()){localStorage.setItem(newsDesktopKey(),'0');if(pushKey)await pushStop().catch(()=>{});say('이 기기 알림을 껐습니다.')}
  else if(await Notification.requestPermission()==='granted'){localStorage.setItem(newsDesktopKey(),'1');try{if(pushKey){say('이 기기를 등록하는 중입니다.');await Promise.race([pushStart(),new Promise((_,no)=>setTimeout(no,20000))])}say('이 기기에서 알림을 받습니다.')}catch(err){say('알림 서버에 등록하지 못했습니다. 인터넷 연결을 확인하고 껐다가 다시 켜 주세요.')}}
  else say('브라우저가 알림을 막고 있습니다. 주소창 옆 설정에서 알림을 허용한 뒤 다시 누르세요.');
  if(tab==='home')render();
 }
});
// 다른 탭에서 켜거나 끄면 이 탭도 맞춘다.
window.addEventListener?.('storage',e=>{if(e.key===newsDesktopKey()){pushNext=0;void pushCheck()}});
if(typeof setInterval==='function'){setInterval(newsCheck,60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)void newsCheck()})}
