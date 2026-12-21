/* Dawith document editor. Store a deliberately restricted HTML fragment as text.
 * No raw imported HTML, URLs, arbitrary attributes, scripts, or embedded objects.
 */
const DawithEditor=(()=>{
  const marker='DWDOC1:';
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const tags=new Set(['P','DIV','BR','H2','H3','UL','OL','LI','STRONG','B','EM','I','U','S','TABLE','THEAD','TBODY','TR','TD','TH','HR','SPAN']);
  const reject=new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','IMG','VIDEO','AUDIO','INPUT','BUTTON','TEXTAREA','FORM','LINK','META']);
  function sanitize(html){
    const doc=new DOMParser().parseFromString('<body>'+String(html||'')+'</body>','text/html');
    function serialize(node){
      if(node.nodeType===3)return escape(node.nodeValue);
      if(node.nodeType!==1||reject.has(node.tagName))return '';
      const children=Array.from(node.childNodes).map(serialize).join('');
      if(!tags.has(node.tagName))return children;
      const tag=node.tagName.toLowerCase();let attrs='';
      if(['TD','TH'].includes(node.tagName)){
        for(const key of ['colspan','rowspan']){const n=Number(node.getAttribute(key));if(Number.isInteger(n)&&n>1&&n<=12)attrs+=' '+key+'="'+n+'"'}
      }
      const align=node.style?.textAlign||node.getAttribute('align');
      const styles=[];
      if(['left','center','right','justify'].includes(align))styles.push('text-align:'+align);
      const weight=node.style?.fontWeight;
      if(['bold','700','600'].includes(weight))styles.push('font-weight:700');
      if(node.style?.fontStyle==='italic')styles.push('font-style:italic');
      const decoration=node.style?.textDecorationLine||node.style?.textDecoration;
      if(['underline','line-through'].includes(decoration))styles.push('text-decoration:'+decoration);
      if(styles.length)attrs+=' style="'+styles.join(';')+'"';
      if(['br','hr'].includes(tag))return '<'+tag+attrs+'>';
      return '<'+tag+attrs+'>'+children+'</'+tag+'>';
    }
    return Array.from(doc.body.childNodes).map(serialize).join('');
  }
  function bodyHtml(value){
    const s=String(value??'');
    return s.startsWith(marker)?sanitize(s.slice(marker.length)):'<div class="doc-plain">'+escape(s)+'</div>';
  }
  const forms={
    '일반 기안':['기안 목적','주요 내용','요청 및 협조 사항'],
    '업무 협조':['협조 요청 사항','세부 내용','회신 기한'],
    '사업 계획서':['사업 목적','사업 개요','세부 추진 내용','예산 계획','기대 효과'],
    '사업 결과보고':['사업 개요','추진 실적','평가 및 개선 사항','향후 계획'],
    '업무일지':['업무 일시 및 대상','주요 업무 내용','특이 사항 및 후속 조치'],
    '회의록':['일시 및 장소','참석자','안건 및 논의 내용','결정 사항','후속 조치'],
    '공문':['수신 및 참조','본문','붙임'],
    '일반기안':['기안 목적','주요 내용','요청 및 협조 사항'],
    '계획서':['사업 목적','사업 개요','세부 추진 내용','예산 계획','기대 효과'],
    '결과보고':['사업 개요','추진 실적','평가 및 개선 사항','향후 계획'],
    '지출품의':['지출 목적','구입 및 지출 내역','산출 근거'],
    '지출결의':['지출 내용','지출 내역 및 증빙','비고'],
    '휴가신청':['휴가 사유','업무 인수인계'],
    '출장신청':['출장 목적','출장 장소 및 업무','비고'],
    '초과근무신청':['초과근무 사유','예정 업무'],
    '초과근무결과보고':['실제 수행 내용','업무 결과']
  };
  const template=kind=>(forms[kind]||forms['일반 기안']).map((v,i)=>'<h3>'+(i+1)+'. '+escape(v)+'</h3><p><br></p>').join('');
  function tool(label,cmd,icon=label){return '<button type="button" data-cmd="'+cmd+'" title="'+escape(label)+'" aria-label="'+escape(label)+'">'+escape(icon)+'</button>'}
  function field(value='',kind='일반 기안'){
    return '<div class="dawith-editor" data-kind="'+escape(kind)+'"><div class="doc-toolbar" role="toolbar" aria-label="문서 편집">'+
    tool('실행 취소','undo','↶')+tool('다시 실행','redo','↷')+'<span class="tool-divider"></span>'+
    tool('일반 문단','paragraph','본문')+tool('제목','heading','제목')+tool('굵게','bold','B')+tool('기울임','italic','I')+tool('밑줄','underline','U')+
    '<span class="tool-divider"></span>'+tool('글머리 기호','insertUnorderedList','• 목록')+tool('번호 목록','insertOrderedList','1. 목록')+
    tool('왼쪽 정렬','justifyLeft','좌')+tool('가운데 정렬','justifyCenter','중')+tool('오른쪽 정렬','justifyRight','우')+
    tool('표 삽입','table','표')+tool('표 행 추가','row','행 추가')+tool('구분선','rule','―')+tool('기본 양식 넣기','template','양식')+
    '</div><div class="doc-paper-wrap"><div class="doc-paper"><div class="doc-edit-area" contenteditable="true" role="textbox" aria-label="문서 본문 편집" aria-multiline="true" spellcheck="true">'+(value?(value.startsWith(marker)?bodyHtml(value):escape(value).replace(/\n/g,'<br>')):'<p><br></p>')+'</div></div></div><textarea hidden name="body" aria-label="저장용 본문">'+escape(value)+'</textarea><div class="doc-editor-hint"><span>본문을 직접 편집하고 표·목록·제목을 넣을 수 있습니다.</span><span class="doc-count" aria-live="polite"></span></div></div>';
  }
  function sync(form){
    const e=form?.querySelector?.('.dawith-editor'),area=e?.querySelector('.doc-edit-area'),field=e?.querySelector('textarea[name=body]');
    if(!area||!field)return true;
    const html=sanitize(area.innerHTML),empty=!area.textContent.trim()&&!area.querySelector('table');
    field.value=empty?'':marker+html;
    const count=e.querySelector('.doc-count');if(count)count.textContent=field.value.length.toLocaleString()+' / 20,000';
    return field.value.length<=20000;
  }
  let selection=null;
  function saveSelection(area){const s=window.getSelection();if(s?.rangeCount&&area.contains(s.anchorNode)&&area.contains(s.focusNode))selection={area,range:s.getRangeAt(0).cloneRange()}}
  function restore(area){area.focus();if(selection?.area===area){try{const s=window.getSelection();s.removeAllRanges();s.addRange(selection.range)}catch{}}}
  function insert(area,html){restore(area);document.execCommand('insertHTML',false,sanitize(html));sync(area.closest('form'))}
  function bind(){
    document.addEventListener('selectionchange',()=>{const area=document.activeElement?.closest?.('.doc-edit-area');if(area)saveSelection(area)});
    document.addEventListener('input',e=>{const area=e.target.closest?.('.doc-edit-area');if(area){saveSelection(area);sync(area.closest('form'))}});
    document.addEventListener('paste',e=>{const area=e.target.closest?.('.doc-edit-area');if(area){e.preventDefault();const text=e.clipboardData?.getData('text/plain')||'';document.execCommand('insertText',false,text);sync(area.closest('form'))}});
    document.addEventListener('drop',e=>{if(e.target.closest?.('.doc-edit-area'))e.preventDefault()});
    document.addEventListener('mousedown',e=>{const b=e.target.closest?.('.doc-toolbar button');if(b){const area=b.closest('.dawith-editor').querySelector('.doc-edit-area');saveSelection(area);e.preventDefault()}});
    document.addEventListener('click',e=>{
      const b=e.target.closest?.('.doc-toolbar button');if(!b)return;
      const editor=b.closest('.dawith-editor'),area=editor.querySelector('.doc-edit-area'),form=editor.closest('form'),cmd=b.dataset.cmd;
      restore(area);
      if(cmd==='table'){insert(area,'<table><tbody><tr><th>항목</th><th>내용</th><th>비고</th></tr><tr><td><br></td><td><br></td><td><br></td></tr><tr><td><br></td><td><br></td><td><br></td></tr></tbody></table><p><br></p>');}
      else if(cmd==='row'){const n=window.getSelection()?.anchorNode;const cell=(n?.nodeType===1?n:n?.parentElement)?.closest('td,th');const row=cell?.closest('tr');if(!row||!area.contains(row)){alert('표 안에 커서를 놓아 주세요.');return}if(row.closest('table').rows.length>=60)return;const newRow=row.cloneNode(true);for(const c of newRow.cells)c.innerHTML='<br>';row.after(newRow)}
      else if(cmd==='template'){if(area.textContent.trim()&&!confirm('현재 본문을 유지하고 양식을 추가하시겠습니까?'))return;insert(area,template(form?.querySelector('[name=kind],[name=type]')?.value||editor.dataset.kind||'일반 기안'))}
      else if(cmd==='rule')insert(area,'<hr><p><br></p>');
      else if(cmd==='heading'||cmd==='paragraph')document.execCommand('formatBlock',false,cmd==='heading'?'H3':'P');
      else document.execCommand(cmd,false,null);
      saveSelection(area);sync(form);
    });
    document.addEventListener('submit',e=>{if(!sync(e.target)){e.preventDefault();e.stopImmediatePropagation();alert('본문이 너무 깁니다. 20,000자 이하로 줄여 주세요.')}},true);
  }
  if(typeof document!=='undefined'&&typeof window!=='undefined')bind();
  return {field,bodyHtml,sanitize,sync,template,marker,escape};
})();

function printDawithDocument(){const source=document.querySelector('.document-preview[open] .doc-print-sheet')||document.querySelector('.doc-print-sheet');if(!source)return;const target=document.createElement('div');target.id='dawith-print-target';target.appendChild(source.cloneNode(true));document.body.appendChild(target);const cleanup=()=>{target.remove();window.removeEventListener('afterprint',cleanup)};window.addEventListener('afterprint',cleanup);window.print();}
