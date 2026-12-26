/* 화면을 닫아도 오는 알림만 맡는다. 화면 파일이나 자료를 저장하지 않는다. */
const words={turn:'결재할 문서가 왔습니다',approved:'결재가 끝났습니다',rejected:'문서가 반려되었습니다',shared:'참조·공람 문서가 왔습니다',leave:'연차 안내가 왔습니다',announce:'새 공지가 있습니다',pay:'급여명세서가 나왔습니다'};
self.addEventListener('push',e=>{
 let x={};try{x=e.data.json()}catch{}
 const more=Number(x.count)>1?' 외 '+(Number(x.count)-1)+'건':'';
 e.waitUntil(self.registration.showNotification('복지온',{body:(words[x.kind]||'새 소식이 있습니다')+more,icon:'/brand/icon-192.png',badge:'/brand/icon-192.png',tag:'bokjion-news',renotify:true,lang:'ko'}));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{const open=list.find(x=>new URL(x.url).pathname.startsWith('/office/'));return open?open.focus():self.clients.openWindow('/office/index.html')}));
});
