/* 공휴일 계산. 「공휴일에 관한 법률」과 「관공서의 공휴일에 관한 규정」(2026. 5. 11. 시행)을 따른다. 선거일과 임시공휴일은 그때그때 정하므로 없다. */
// 해마다 [설날, 부처님 오신 날, 추석]의 양력 날짜. 음력 계산이 브라우저마다 달라 표로 둔다.
const lunarHolidays={2026:['02-17','05-24','09-25'],2027:['02-07','05-13','09-15'],2028:['01-27','05-02','10-03'],2029:['02-13','05-20','09-22'],2030:['02-03','05-09','09-12'],2031:['01-23','05-28','10-01'],2032:['02-11','05-16','09-19'],2033:['01-31','05-06','09-08'],2034:['02-19','05-25','09-27'],2035:['02-08','05-15','09-16'],2036:['01-28','05-03','10-04'],2037:['02-15','05-22','09-24'],2038:['02-04','05-11','09-13'],2039:['01-24','04-30','10-02'],2040:['02-12','05-18','09-21']};
const holidayYears=Object.keys(lunarHolidays).map(Number);
function koreanHolidays(year){
 const lunar=lunarHolidays[year];if(!lunar)return [];
 const move=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*864e5).toISOString().slice(0,10),week=day=>new Date(day+'T00:00:00Z').getUTCDay();
 const [seol,buddha,chuseok]=lunar.map(x=>year+'-'+x);
 // 셋째 값: 대체공휴일이 생기는 요일. 새해 첫날과 현충일은 대체하지 않는다.
 const both=[0,6],list=[['01-01','새해 첫날',null],['03-01','삼일절',both],['05-01','노동절',both],['05-05','어린이날',both],['06-06','현충일',null],['07-17','제헌절',both],['08-15','광복절',both],['10-03','개천절',both],['10-09','한글날',both],['12-25','성탄절',both]].map(([d,...x])=>[year+'-'+d,...x]);
 list.push([buddha,'부처님 오신 날',both],[move(seol,-1),'설날 연휴',[0]],[seol,'설날',[0]],[move(seol,1),'설날 연휴',[0]],[move(chuseok,-1),'추석 연휴',[0]],[chuseok,'추석',[0]],[move(chuseok,1),'추석 연휴',[0]]);
 const days=new Map();for(const [d,name,rule] of list.sort((a,b)=>a[0]<b[0]?-1:1)){const x=days.get(d)||{names:[],rules:[]};x.names.push(name);if(rule)x.rules.push(rule);days.set(d,x)}
 const extra=new Map();
 for(const [d,x] of days){
  // 주말이면 겹친 공휴일마다 하루씩, 평일에 겹치면 하루를 대체한다.
  const weekend=both.includes(week(d));let needs=weekend?x.rules.filter(r=>r.includes(week(d))).length:x.names.length>1&&x.rules.length?1:0;
  while(needs-->0){let to=move(d,1);while(days.has(to)||extra.has(to)||both.includes(week(to)))to=move(to,1);
  extra.set(to,'대체공휴일('+x.names.join('·')+')')}
 }
 return [...[...days].map(([d,x])=>({date:d,name:x.names.join('·')})),...[...extra].map(([d,name])=>({date:d,name}))].sort((a,b)=>a.date<b.date?-1:1);
}
const holidayFill=()=>{const now=Number(koreaToday().slice(0,4)),years=holidayYears.filter(y=>y>=now&&y<now+3);
 return !years.length?'':'<div class="actions">'+years.map(y=>'<button type="button" data-holiday-fill="'+y+'">'+y+'년 공휴일 채우기</button>').join('')+'</div><p class="muted">위 칸에 없는 날만 더합니다. 대체공휴일도 들어갑니다. 선거일과 임시공휴일은 직접 적으세요. 다 넣은 뒤 저장을 눌러야 반영됩니다.</p>'};
// 관리자 홈: 올해 공휴일이 하나도 없거나, 12월인데 내년 것이 없으면 알린다.
function holidayTodos(){
 if(data.role!=='admin'||!orgModuleOn('hr'))return [];
 const today=koreaToday(),year=Number(today.slice(0,4)),has=y=>orgSettingsNow().holidays.some(x=>x.date.startsWith(y+'-')),need=!has(year)?year:today.slice(5,7)==='12'&&!has(year+1)?year+1:0;
 return need&&lunarHolidays[need]?[['쉬는 날',need+'년 공휴일이 아직 없습니다','근무일과 휴일수당 계산에 씁니다',btn('넣으러 가기','holiday-open','1')]]:[];
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b||busy)return;const d=b.dataset;
 if(d.holidayOpen){if(!leaveComposer())return;orgTab='work';show('settings');const t=main.querySelector('textarea[name=holidays]');t?.scrollIntoView({block:'center'});t?.focus({preventScroll:true})}
 if(!d.holidayFill)return;
 const t=b.closest('form').querySelector('textarea[name=holidays]'),now=workRuleValue({section:'holidays',holidays:t.value}),had=new Set(now.map(x=>x.date)),more=koreanHolidays(Number(d.holidayFill)).filter(x=>!had.has(x.date));
 if(!more.length){say(d.holidayFill+'년 공휴일이 이미 모두 들어 있습니다.');return}
 if(now.length+more.length>200){say('쉬는 날은 200개까지 넣을 수 있습니다. 지난 해의 날을 먼저 지우세요.');return}
 t.value=[...now,...more].sort((x,y)=>x.date<y.date?-1:1).map(x=>x.date+' '+x.name).join('\n');t.dispatchEvent(new Event('input',{bubbles:true}));t.focus();
 say(d.holidayFill+'년 공휴일 '+more.length+'일을 넣었습니다. 확인하고 "쉬는 날 저장"을 누르세요.');
});
