import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

test('custom form builder and actual typed input controls stay escaped and role-aware',()=>{
 const context=vm.createContext({
   document:{addEventListener(){}},
   esc:x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
   roles:{admin:'관리자',manager:'팀장',finance:'회계',staff:'직원'},
   kinds:['일반 기안','업무 협조'],DawithEditor:{field:()=>'<div>editor</div>'}
 });
 vm.runInContext(fs.readFileSync('public/office/org-settings.js','utf8'),context);
 vm.runInContext(fs.readFileSync('public/office/admin-settings.js','utf8'),context);
 vm.runInContext(`
  const template={id:'test',version:1,name:'교육 참가',kind:'일반 기안',title:'교육',body:'',
    approvers:['owner'],allowedRoles:['staff'],departmentId:'dep',fields:[
      {id:'f1',label:'<교육 장소>',type:'text',required:true,options:[]},
      {id:'f2',label:'교육일',type:'date',required:true,options:[]},
      {id:'f3',label:'참가비',type:'number',required:false,options:[]},
      {id:'f4',label:'교육 유형',type:'select',required:true,options:['<온라인>','집합']},
      {id:'f5',label:'주요 내용',type:'long',required:false,options:[]}
    ]};
  const data={user:{id:'author'},role:'staff',members:[{user_id:'owner',role:'admin',name:'관리자'}],
   adminSettings:{departments:[{id:'dep',name:'복지팀'}],memberDepartments:[{user_id:'author',department_id:'dep'}],templates:[template]}};
 `,context);
 let html=vm.runInContext('renderTemplateInputs(template)',context);
 assert.match(html,/&lt;교육 장소&gt; \(필수\)/);
 assert.match(html,/data-field-value="f1" required/);
 assert.match(html,/type="date"/);
 assert.match(html,/type="number" step="any"/);
 assert.match(html,/<textarea data-field-value="f5"/);
 assert.match(html,/&lt;온라인&gt;/);
 assert.doesNotMatch(html,/<온라인>/);
 html=vm.runInContext("renderTemplateInputs(template,{f1:'<장소>',f2:'2026-12-22',f4:'집합',f5:'<메모>'})",context);
 assert.match(html,/value="&lt;장소&gt;"/);
 assert.match(html,/value="2026-12-22"/);
 assert.match(html,/value="집합" selected/);
 assert.match(html,/&lt;메모&gt;<\/textarea>/);
 html=vm.runInContext('adminTemplateForm(template)',context);
 assert.match(html,/입력 항목 추가/);
 assert.match(html,/작성 가능 부서/);
 assert.match(html,/value="staff" checked/);
 assert.match(html,/value="dep" selected/);
 assert.match(vm.runInContext('renderAdminTemplateSubmit()',context),/교육 참가/);
 assert.doesNotMatch(vm.runInContext("data.role='finance';renderAdminTemplateSubmit()",context),/교육 참가/);
 assert.deepEqual(JSON.parse(vm.runInContext(`
  JSON.stringify(adminSettingsSubmit({action:'admin_template_submit',version:'1'},{
    querySelectorAll:()=>[{dataset:{fieldValue:'f1'},value:'서울'},{dataset:{fieldValue:'f2'},value:'2026-12-22'}]
  }))
 `,context)),{action:'admin_template_submit',version:1,fieldValues:{f1:'서울',f2:'2026-12-22'}});
});
