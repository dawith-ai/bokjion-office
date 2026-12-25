// 서버가 스스로 만드는 백업의 상태. 자체 설치 서버에만 있고, 기관 관리자만 본다.
let serverBackup=null,serverBackupAt=0;
// 화면을 그리기 전에 부른다. 쓰던 입력을 지우지 않도록 스스로 다시 그리지 않는다.
async function loadServerBackup(){
 if(Date.now()-serverBackupAt<60000)return;serverBackupAt=Date.now();
 try{
  const r=await fetch('/auth/backup',{signal:AbortSignal.timeout(3000)});if(!r.ok||!r.headers.get('content-type')?.includes('json'))return;
  const x=await r.json();serverBackup=x.supported?x:null;
  if(!serverBackup)serverBackupAt=Infinity;
 }catch{/* 체험판과 다른 서버에는 이 기능이 없다. */}
}
const serverBackupLate=()=>serverBackup&&(serverBackup.error||serverBackup.last&&Date.parse(koreaToday())-Date.parse(serverBackup.last)>2*86400000);
function serverBackupPanel(){
 if(!serverBackup)return '';
 const b=serverBackup;
 return '<section class="panel"><h2>서버 자동 백업</h2>'+
  (b.error?'<p class="notice" role="alert">'+esc(b.error)+'</p>':'')+
  '<p>'+(b.last?'마지막 백업은 <strong>'+dayLabel(b.last)+'</strong>입니다. '+b.count+'개를 보관하고 있습니다.':'아직 만든 백업이 없습니다. 몇 분 뒤 다시 확인해 주세요.')+'</p>'+
  '<p>서버가 켜져 있으면 하루 한 번 전체 자료를 백업하고, 최근 14개를 남깁니다.</p>'+
  '<p class="notice">백업이 같은 컴퓨터에 있으면 그 컴퓨터가 고장 날 때 함께 잃습니다. 한 달에 한 번은 아래 폴더의 최신 파일을 외장 디스크로 옮겨 두세요.</p>'+
  '<p class="muted" style="overflow-wrap:anywhere">'+esc(b.folder)+'</p></section>';
}
const serverBackupTodos=()=>serverBackupLate()?[['백업','자동 백업이 멈췄습니다',serverBackup.error||'마지막 백업: '+dayLabel(serverBackup.last),btn('백업 보기','tab','backup')]]:[];
