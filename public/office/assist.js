/* AI 부탁 글 복사. 복지온은 AI에 접속하지 않는다. 직원이 적은 메모와 문서 형식만 글로 만들어 복사한다. */
let assistMemo='',assistAnswer='',assistUsed=false;
const assistOn=()=>!!orgSettingsNow().assist?.prompt;
function assistPanel(kind){
 return !assistOn()?'':'<details class="work-details assist"'+(assistMemo||assistAnswer?' open':'')+'><summary>AI에게 초안 부탁하기</summary>'+
 '<p>쓰시는 Claude나 ChatGPT에 붙여넣을 부탁 글을 만들어 드립니다. 복지온이 AI로 보내는 것은 없습니다.</p>'+
 '<label>무엇을 쓰려고 하나요?<textarea data-assist-memo rows="4" maxlength="2000" placeholder="'+esc(assistHints[kind]||assistHints['일반 기안'])+'">'+esc(assistMemo)+'</textarea></label>'+
 '<p class="notice">이용자 이름, 연락처, 주민등록번호, 상담 내용은 적지 마세요. 붙여넣은 글은 AI 회사로 갑니다.</p>'+
 '<div class="actions"><button type="button" class="primary" data-assist-copy>부탁 글 복사</button></div>'+
 '<div data-assist-next'+(assistAnswer?'':' hidden')+'><ol><li>Claude나 ChatGPT를 열고 붙여넣습니다.</li><li>나온 글을 모두 복사해 아래 칸에 붙여넣고 본문에 넣습니다. 제목과 표는 서식으로 바뀝니다.</li><li>날짜, 금액, 이름이 맞는지 직접 확인합니다. AI는 없는 일도 그럴듯하게 씁니다.</li></ol>'+
 '<div class="actions"><a class="button" href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">Claude 열기</a><a class="button" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">ChatGPT 열기</a></div><label>AI가 쓴 글<textarea data-assist-answer rows="5" maxlength="20000">'+esc(assistAnswer)+'</textarea></label><div class="actions"><button type="button" data-assist-insert>본문에 넣기</button></div></div></details>';
}
const assistHints={
 '일반 기안':'예: 1월에 사무실 난방기를 점검받으려고 함. 오래돼서 소리가 남',
 '업무 협조':'예: 설 행사 때 운영지원팀에 강당 의자 40개 배치를 부탁',
 '사업 계획서':'예: 혼자 사는 어르신 20명과 매달 두 번 요리 모임. 3월부터 11월까지. 후원금 200만원',
 '사업 결과보고':'예: 요리 모임 16번, 평균 18명 참여. 만족도 4.6점. 장소가 좁았음',
 '업무일지':'예: 오전 급식 준비, 38명 이용. 오후 자원봉사자 교육',
 '회의록':'예: 설 행사 준비 회의. 떡국 100인분으로 정함. 장보기는 1월 20일까지 복지팀',
 '공문':'예: 구청에 후원 물품 배분 결과를 알리는 공문'
};
// 부탁 글에는 문서 종류, 형식, 직원이 적은 메모만 들어간다. 기관 이름, 제목, 본문은 넣지 않는다.
function assistPrompt(kind,memo){
 const heads=[...(kindExamples[kind]?.[1]||'').matchAll(/<h3>(.*?)<\/h3>/g)].map(m=>'- '+m[1]);
 return ['한국 사회복지기관에서 쓰는 "'+kind+'" 문서의 본문 초안을 써 주세요.','','[쓰려는 내용]',memo.trim(),'',
  ...(heads.length?['[본문 순서]',...heads,'']:[]),
  '[지켜 주세요]','- 위에 적힌 사실만 쓰고, 모르는 날짜·금액·이름·숫자는 지어내지 말고 ○○로 비워 두세요.','- 짧고 쉬운 문장으로 쓰고, 과장이나 인사말은 빼세요.',
  ...(kind==='공문'?['- 1. 2. 처럼 번호를 붙인 공문 문체로 쓰고, 마지막은 "끝."으로 마치세요.']:[]),
  '- 비교하거나 나열할 내용은 표나 목록으로 정리하고, 마크다운으로 쓰세요.','- 제목과 결재란은 빼고 본문만 쓰세요. 설명이나 덧붙이는 말도 쓰지 마세요.'].join('\n');
}
// 번호 모양이 분명한 것만 찾는다. 이름은 기계로 가려낼 수 없어 안내문으로 알린다.
const assistPrivate=text=>[[/(^|\D)\d{6}\s*-?\s*[1-8]\d{6}(?!\d)/,'주민등록번호'],[/(^|\D)01[016789][\s.-]?\d{3,4}[\s.-]?\d{4}/,'전화번호'],[/[^\s@]+@[^\s@]+\.[a-z]{2,}/i,'이메일']].filter(([re])=>re.test(text)).map(x=>x[1]);
async function assistCopy(b){
 const f=composerForm(),box=b.closest('.assist'),memo=box.querySelector('[data-assist-memo]').value;
 if(!memo.trim()){say('무엇을 쓰려는지 한 줄이라도 적어 주세요.');return}
 const found=assistPrivate(memo);if(found.length){say(found.join(', ')+'로 보이는 글자가 있습니다. 지운 뒤 다시 눌러 주세요.');return}
 const text=assistPrompt(f.elements.kind.value,memo);
 box.querySelector('[data-assist-next]').hidden=false;box.querySelector('[data-assist-text]')?.remove();
 try{await navigator.clipboard.writeText(text);say('부탁 글을 복사했습니다. Claude나 ChatGPT에 붙여넣으세요.')}
 catch{b.parentElement.insertAdjacentHTML('afterend','<label data-assist-text>아래 글을 복사하세요<textarea readonly rows="8">'+esc(text)+'</textarea></label>');box.querySelector('[data-assist-text] textarea').select();say('자동으로 복사하지 못했습니다. 나온 글을 직접 복사해 주세요.')}
}
// 마크다운의 제목, 목록, 표, 굵은 글씨만 서식으로 바꾼다. 나머지 기호는 떼고 글자만 남긴다.
function assistHtml(text){
 const word=s=>esc(s.trim()).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*(?!\*)/g,'$1$2').replace(/`([^`]+)`/g,'$1').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/&lt;br ?\/?&gt;/g,'<br>');
 const cells=s=>s.trim().replace(/^\||\|$/g,'').split('|'),rule=s=>!!s&&s.includes('|')&&cells(s).every(c=>/^\s*:?-{2,}:?\s*$/.test(c));
 const lines=text.replace(/\r/g,'').split('\n').map(x=>x.trim()),out=[];let list=false,rows=null;
 const close=()=>{if(list){out.push('</ul>');list=false}if(rows){out.push('<table><tbody>'+rows.map((r,i)=>'<tr>'+r.map(c=>i?'<td>'+c+'</td>':'<th>'+c+'</th>').join('')+'</tr>').join('')+'</tbody></table>');rows=null}};
 lines.forEach((s,i)=>{let m;
  if(/^```/.test(s)||/^(-{3,}|\*{3,}|_{3,})$/.test(s)){close();return}
  if(rule(s)&&rows?.length===1)return;
  if(/^\|.*\|$/.test(s)||s.includes('|')&&(rows||rule(lines[i+1]))){if(list)close();(rows??=[]).push(cells(s).map(word));return}
  // 목록 사이의 빈 줄은 목록을 끊지 않는다.
  if(!s){if(rows)close();return}
  if(m=/^#{1,6}\s+(.+)$/.exec(s)){close();out.push('<h3>'+word(m[1])+'</h3>');return}
  if(m=/^[-*•]\s+(.+)$/.exec(s)){if(rows)close();if(!list){list=true;out.push('<ul>')}out.push('<li>'+word(m[1])+'</li>');return}
  // 번호가 붙은 공문 문장은 번호를 글자로 남긴다.
  close();out.push('<p>'+word(s.replace(/^>\s?/,''))+'</p>');
 });
 close();return out.join('');
}
function assistInsert(b){
 if(saveFlight){say('저장을 마친 뒤 다시 눌러 주세요.');return}
 const answer=b.closest('.assist').querySelector('[data-assist-answer]').value;if(!answer.trim()){say('AI가 쓴 글을 먼저 붙여넣어 주세요.');return}
 let v;try{v=readComposer(composerForm())}catch(e){say(e.message);return}
 const split=splitKindBody(v.kind,v.body);if(split.body.trim()&&!confirm('지금 쓴 본문을 AI가 쓴 글로 바꿀까요?'))return;
 const body=joinKindBody(v.kind,split.values,'DWDOC1:'+DawithEditor.sanitize(assistHtml(answer)));
 if(body.length>20000){say('글이 20,000자를 넘습니다. 나누어 넣어 주세요.');return}
 composerState={...v,body};assistMemo=assistAnswer='';assistUsed=true;render();scheduleComposer();main.querySelector('.doc-edit-area')?.scrollIntoView({block:'center'});say('본문에 넣었습니다. 날짜, 금액, 이름이 맞는지 확인하고 ○○를 채워 주세요.');
}
document.addEventListener('change',e=>{if(e.target.name==='kind'){const m=main.querySelector('[data-assist-memo]');if(m)m.placeholder=assistHints[e.target.value]||''}});
document.addEventListener('input',e=>{if(e.target.matches?.('[data-assist-memo]'))assistMemo=e.target.value;if(e.target.matches?.('[data-assist-answer]'))assistAnswer=e.target.value});
