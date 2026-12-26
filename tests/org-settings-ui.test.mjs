import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { normalizeSettings, orgSettingsAction, orgSettingsData } from '../lib/org-settings.mjs';
import { officeAdapter, openDatabase } from '../selfhost/database.mjs';

const source=['modules','delegations','org-settings','work-rules','holidays'].map(n=>fs.readFileSync('public/office/'+n+'.js','utf8')).join('\n');
const plain=x=>JSON.parse(JSON.stringify(x));
const settings=(over={})=>({v:1,facilityType:'',color:'',modules:{budget:true,accounting:true,performance:true,hr:true},positions:[],
 docNumber:{prefix:'',style:'plain',digits:6},hiddenKinds:[],workHours:{start:'09:00',end:'18:00',breakMinutes:60},
 approval:{headUserId:'',selfFinal:false,defaultChain:[]},finalApprovers:[],letterClerks:[],shiftWorkers:[],shifts:[],memberHours:[],holidays:[],workLimit:{on:true,hours:52,warnHours:4},leaveRule:{basis:'fiscal',extraDays:0},leaveTypes:[['sick','병가'],['family','경조휴가'],['public','공가'],['care','가족돌봄휴가'],['reward','보상휴가']].map(([id,name])=>({id,name,pay:'',limitDays:0,note:''})),calendar:{shareLeave:false},assist:{prompt:false},
 letterhead:{sender:'',zip:'',address:'',phone:'',fax:'',email:'',homepage:''},...over});

function screen({role='admin',me='head',orgSettings,confirmed=true}={}){
 const sent=[],said=[],style=new Map(),meta={content:'#ffffff',setAttribute(k,v){this[k]=v}};
 const dirty=[];
 const context=vm.createContext({
  document:{addEventListener(){},documentElement:{style:{setProperty:(k,v)=>style.set(k,v),removeProperty:k=>style.delete(k)}},querySelector:()=>meta,getElementById:()=>null},
  main:{querySelectorAll:()=>dirty},confirm:()=>confirmed,say:x=>said.push(x),action:x=>sent.push(x),
  esc:x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  roles:{admin:'기관 관리자',manager:'결재 관리자',finance:'회계 담당',staff:'일반 직원',retired:'퇴직'},
  kinds:['일반 기안','업무 협조','사업 계획서','사업 결과보고','업무일지','회의록','공문'],
  renderAdminSettings:box=>{box.innerHTML='부서 화면'},
  data:{role,user:{id:me},organization:{id:'org',name:'가온 <시설>'},orgSettings,members:[
   {user_id:'head',name:'김가온',role:'admin'},{user_id:'lead',name:'이나래',role:'manager'},{user_id:'money',name:'박다온',role:'finance'},
   {user_id:'staff',name:'최라온',role:'staff'},{user_id:'gone',name:'정마루',role:'retired'}]},
 });
 vm.runInContext(source,context);
 const run=code=>vm.runInContext(code,context);
 const page=tab=>{const body={innerHTML:''},box={innerHTML:'',querySelector:q=>q==='[data-org-body]'?body:null};
  context.box=box;run(`orgTab=${JSON.stringify(tab)};renderOrgSettings(box)`);return box.innerHTML+body.innerHTML};
 return {context,run,page,sent,said,style,meta,dirty};
}
const withSettings=(over,rest={})=>({settings:settings(over),version:3,theme:null,logo:null,titles:[],...rest});

test('without server settings every helper keeps the v0.18 behaviour',()=>{
 const {run,context}=screen();
 for(const missing of ['keep','drop']){
  if(missing==='drop')context.data={};
  assert.equal(run("docNo('2026-000012')"),'2026-000012');
  assert.equal(run("orgModuleOn('hr')"),true);
  assert.equal(run('orgLogoHtml(36)'),'');
  assert.deepEqual(plain(run('workDefaults()')),{start:'09:00',end:'18:00',breakMinutes:60});
  assert.deepEqual(plain(run("defaultChainFor('staff')")),[]);
  assert.equal(run('visibleKinds().length'),7);
  assert.equal(run("memberTitle('head')"),'');
  run('applyOrgTheme()');
 }
 assert.deepEqual(plain(run('orgSettingsNow()')),plain(normalizeSettings(settings(),(s,m)=>{throw Error(m)})),'화면의 기본값 사본은 서버와 같아야 한다');
});

test('docNo writes the four formats and docNoQuery reads them back',()=>{
 const make=docNumber=>screen({orgSettings:withSettings({docNumber})}).run;
 for(const [docNumber,shown] of [
  [{prefix:'',style:'plain',digits:6},'2026-000012'],[{prefix:'행복',style:'plain',digits:3},'행복-2026-012'],
  [{prefix:'행복',style:'ho',digits:1},'행복\u00a0제2026-12호'],[{prefix:'',style:'ho',digits:1},'제2026-12호']]){
  const run=make(docNumber);
  assert.equal(run("docNo('2026-000012')"),shown);
  assert.equal(run(`docNoQuery(${JSON.stringify(shown)})`),'2026-000012');
 }
 const run=make({prefix:'',style:'ho',digits:1});
 assert.equal(run("docNo('2026-1234567')"),'제2026-1234567호');
 assert.equal(run('docNo(null)'),'');
 for(const text of ['행복 제2026-12호','2026-12','행복-2026-012','2026 - 12 '])assert.equal(run(`docNoQuery(${JSON.stringify(text)})`),'2026-000012',text);
 for(const text of ['회의록','회의록 2026-12','010-1234-5678','2026-12-22','2026년 12월',''])assert.equal(run(`docNoQuery(${JSON.stringify(text)})`),text);
});

test('the default number format leaves searches untouched',()=>{
 const {run}=screen({});
 for(const text of ['2026-12','회의록 2026-12','2026-000012'])assert.equal(run(`docNoQuery(${JSON.stringify(text)})`),text);
});

test('member labels prefer titles and stay escaped on screen',()=>{
 const {run,page}=screen({orgSettings:withSettings({positions:['<b>관장</b>']},{titles:[{user_id:'head',title:'<b>관장</b>'}]})});
 assert.equal(run("memberLabel('head')"),'김가온\u00a0·\u00a0<b>관장</b>');
 assert.equal(run("memberLabel('lead')"),'이나래\u00a0·\u00a0결재\u00a0관리자');
 assert.equal(run("memberLabel('gone')"),'정마루\u00a0·\u00a0퇴직');
 assert.equal(run("memberLabel('nobody')"),'직원');
 for(const tab of ['people','approval'])assert.doesNotMatch(page(tab),/<b>/);
 assert.match(page('approval'),/&lt;b&gt;관장/);
 assert.match(page('display'),/가온 &lt;시설&gt;/);
});

test('default chain, candidates and own final step follow the head rule',()=>{
 const make=(me,approval)=>screen({me,orgSettings:withSettings({approval})}).run;
 const chain=(me,approval)=>plain(make(me,approval)(`defaultChainFor('${me}')`));
 const own={headUserId:'head',selfFinal:true,defaultChain:['lead','head']},off={...own,selfFinal:false};
 assert.deepEqual(chain('staff',own),['lead','head']);
 assert.deepEqual(chain('lead',own),['head']);
 assert.deepEqual(chain('head',own),['lead','head']);
 assert.deepEqual(chain('head',off),['lead']);
 assert.deepEqual(chain('head',{...own,defaultChain:['head','lead']}),['lead']);
 assert.deepEqual(chain('head',{...own,defaultChain:[]}),[]);
 const ids=(me,approval)=>plain(make(me,approval)('approverCandidates().map(m=>m.user_id)'));
 assert.deepEqual(ids('staff',own),['head','lead','money']);
 assert.deepEqual(ids('head',own),['head','lead','money']);
 assert.deepEqual(ids('head',off),['lead','money']);
 assert.deepEqual(ids('lead',own),['head','money']);
 const run=make('head',own);
 assert.equal(run("isOwnFinal({author_id:'head',approvers:['lead','head']},1)"),true);
 assert.equal(run("isOwnFinal({author_id:'head',approvers:['lead','head']},0)"),false);
});

test('hidden kinds disappear except the one being edited',()=>{
 const {run}=screen({orgSettings:withSettings({hiddenKinds:['회의록','공문']})});
 assert.deepEqual(plain(run('visibleKinds()')),['일반 기안','업무 협조','사업 계획서','사업 결과보고','업무일지']);
 assert.ok(run("visibleKinds('회의록').includes('회의록')&&!visibleKinds('회의록').includes('공문')"));
});

test('settings page has seven tabs, one primary button per panel and a label for every input',()=>{
 const {page,run}=screen({orgSettings:withSettings({positions:['시설장','팀장']},{logo:'data:image/png;base64,iVBORw0KGgo='})});
 for(const tab of ['display','modules','people','work','approval']){
  const html=page(tab);
  assert.equal(html.match(/data-org-tab=/g).length,7);
  assert.equal(html.match(/aria-pressed="true" ?>[^<]*<\/button>/g).length>=1,true);
  for(const panel of html.split('<section class="panel">').slice(1))assert.equal(panel.match(/<button class="primary"/g)?.length,1,tab);
  assert.doesNotMatch(html,/undefined|null/);
  // 감싸는 label을 지운 뒤에는 숨은 입력만 남아야 한다.
  const rest=html.replace(/<label[\s\S]*?<\/label>/g,'').match(/<(input|select|textarea)[^>]*>/g)||[];
  assert.deepEqual(rest.filter(x=>!x.includes('type="hidden"')),[],tab);
 }
 assert.match(page('admin'),/부서 화면/);
 assert.match(page('presets'),/아직 쓸 수 없습니다/);
 run("globalThis.renderPresetPanel=box=>{box.innerHTML='묶음 화면'}");
 assert.match(page('presets'),/묶음 화면/);
 assert.equal(screen({role:'staff'}).page('display'),'');
});

test('organisation colour sets and clears the three tokens and theme-color',()=>{
 const {context,run,style,meta}=screen({orgSettings:withSettings({},{theme:{brand:'#1f4b7a',brandDark:'#1a4067',tint:'#e9edf2'}})});
 run('applyOrgTheme()');
 assert.deepEqual([...style],[['--brand','#1f4b7a'],['--brand-dark','#1a4067'],['--tint','#e9edf2']]);
 assert.equal(meta.content,'#1f4b7a');
 context.data.orgSettings.theme=null;run('applyOrgTheme()');
 assert.equal(style.size,0);assert.equal(meta.content,'#ffffff');
});

test('each form sends the exact section value',()=>{
 const {context,run,sent,said}=screen({orgSettings:withSettings({positions:['관장','팀장']})});
 const submit=b=>{sent.length=said.length=0;context.b=b;assert.equal(run('orgSettingsSubmit(b,{})'),true);return plain(sent[0]??null)};
 const save=b=>submit({action:'org_settings_save',...b});
 const value=b=>{const r=save(b);assert.equal(r.version,3);assert.equal(r.section,b.section);return r.value};
 assert.deepEqual(value({section:'display',color:'#1f4b7a'}),{color:'#1f4b7a'});
 assert.deepEqual(value({section:'modules',hr:'on'}),{budget:false,accounting:false,performance:false,hr:true});
 assert.deepEqual(value({section:'docNumber',prefix:' 행복 ',style:'ho',digits:'1'}),{prefix:'행복',style:'ho',digits:1});
 assert.deepEqual(value({section:'kinds','hide:공문':'on'}),['공문']);
 assert.deepEqual(value({section:'workHours',start:'08:30',end:'17:30',breakMinutes:'60'}),{start:'08:30',end:'17:30',breakMinutes:60});
 assert.deepEqual(value({section:'approval',headUserId:'head',selfFinal:'on',chain0:'lead',chain1:'',chain2:'head',chain3:''}),{headUserId:'head',selfFinal:true,defaultChain:['lead','head']});
 assert.deepEqual(save({section:'positions',position0:' 시설장 ',was0:'관장',position1:'팀장',was1:'팀장',position2:'사회복지사',was2:''}).value,
  [{name:'시설장',was:'관장'},{name:'팀장'},{name:'사회복지사'}]);

 for(const [b,message] of [
  [{section:'positions',position0:'팀 장',was0:'',position1:'팀장',was1:''},/두 번/],
  [{section:'workHours',start:'18:00',end:'09:00',breakMinutes:'0'},/늦게/],
  [{section:'approval',selfFinal:'on'},/기관장을 먼저/],
  [{section:'approval',chain0:'lead',chain1:'lead'},/같은 사람/]]){assert.equal(save(b),null);assert.match(said[0],message)}

 assert.deepEqual(submit({action:'org_profile_save',name:' 새 이름 '}),{action:'org_profile_save',name:'새 이름',expectedName:'가온 <시설>'});
 assert.equal(submit({action:'org_logo_save'}),null);
 run("orgImageDraft.logo='data:image/png;base64,AAAA'");
 assert.equal(submit({action:'org_seal_save'}),null);
 assert.deepEqual(submit({action:'org_logo_save'}),{action:'org_logo_save',logo:'data:image/png;base64,AAAA',version:3});
 assert.equal(run("orgSettingsSubmit({action:'member_title_save'},{})"),false);
 assert.equal(run('orgSettingsClick({dataset:{tab:"home"}})'),false);
});

test('the real server action accepts every form and the page shows the result',async t=>{
 const sqlite=openDatabase(':memory:');t.after(()=>sqlite.close());
 const db=officeAdapter(sqlite),q=(sql,...a)=>db.prepare(sql).bind(...a);
 const one=async(sql,...a)=>q(sql,...a).first(),all=async(sql,...a)=>q(sql,...a).all().results;
 const {context,run,sent,said,page}=screen();
 q('INSERT INTO organizations VALUES(?,?,?)','org','가온 <시설>','2026-01-01').run();
 for(const m of context.data.members)q('INSERT INTO members VALUES(?,?,?,?,?)','org',m.user_id,m.user_id+'@example.org',m.name,m.role).run();
 const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
 const ctx={q,one,all,db,org:'org',user:{id:'head'},m:{role:'admin'},fail,required:x=>x,result:x=>Response.json(x),now:()=>'2026-01-01',uuid:()=>crypto.randomUUID()};
 const send=async b=>{
  sent.length=said.length=0;context.b={action:'org_settings_save',...b};run('orgSettingsSubmit(b,{})');
  assert.equal(sent.length,1,said[0]);await orgSettingsAction(plain(sent[0]),ctx);
  context.data.orgSettings=await orgSettingsData(ctx);
 };
 await send({section:'display',color:'#1f4b7a'});
 await send({section:'modules',hr:'on'});
 await send({section:'positions',position0:'관장',was0:'',position1:'팀장',was1:''});
 await send({section:'positions',position0:'팀장',was0:'팀장',position1:'시설장',was1:'관장'});
 await send({section:'docNumber',prefix:'행복',style:'ho',digits:'1'});
 await send({section:'kinds','hide:공문':'on'});
 await send({section:'workHours',start:'08:30',end:'17:30',breakMinutes:'60'});
 await send({section:'approval',headUserId:'head',selfFinal:'on',chain0:'lead',chain1:'head'});
 await send({section:'letterhead',sender:' 행복복지관장 ',phone:'02-0'});
 await send({action:'org_profile_save',name:'새 이름'});
 assert.equal((await one('SELECT name FROM organizations')).name,'새 이름');
 const s=plain(run('orgSettingsNow()'));
 assert.deepEqual(s,settings({color:'#1f4b7a',modules:{budget:false,accounting:false,performance:false,hr:true},positions:['팀장','시설장'],docNumber:{prefix:'행복',style:'ho',digits:1},hiddenKinds:['공문'],workHours:{start:'08:30',end:'17:30',breakMinutes:60},approval:{headUserId:'head',selfFinal:true,defaultChain:['lead','head']},letterhead:{sender:'행복복지관장',zip:'',address:'',phone:'02-0',fax:'',email:'',homepage:''}}));
 assert.match(page('display'),/고른 색: 남색/);assert.match(page('display'),/value="행복복지관장"/);
 assert.match(page('approval'),/행복\u00a0제\d{4}-12호/);
 assert.match(page('work'),/value="08:30"/);
});

test('unsaved edits in another form are not dropped without asking',()=>{
 const {context,run,sent,dirty}=screen({confirmed:false,orgSettings:withSettings()});
 context.f={};context.other={};dirty.push(context.f);
 const send=()=>run("orgSettingsSubmit({action:'org_settings_save',section:'display',color:''},f)");
 send();assert.equal(sent.length,1);
 dirty.push(context.other);send();assert.equal(sent.length,1);
});

test('saving personal hours keeps the hidden hours of a shift worker',()=>{
 const kept={userId:'staff',days:[1],start:'09:00',end:'13:00',breakMinutes:0};
 const {run}=screen({orgSettings:withSettings({shiftWorkers:['staff'],memberHours:[kept,{...kept,userId:'gone'}]})});
 const out=plain(run("workRuleValue({section:'memberHours',own0user:'lead',own0start:'10:00',own0end:'15:00',own0break:'0',own0day2:'on'})"));
 assert.deepEqual(out,[{userId:'lead',days:[2],start:'10:00',end:'15:00',breakMinutes:0},kept]);
});
