// 가입 링크, 퇴직·복직. office.js의 esc, say, api, load, roles, data, busy를 사용한다.
let inviteLinkCheck;
function inviteLinkSupported() {
  inviteLinkCheck ??= fetch('/auth/invite-link')
    .then(async r => r.ok && (await r.json()).supported === true)
    .catch(() => false);
  return inviteLinkCheck;
}

function inviteLinkButton(email) {
  return `<button type="button" data-invite-link="${esc(email)}">가입 링크 복사</button>`;
}

async function copyAccountLink(b, path, body, label, life, words) {
  b.disabled = true;
  try {
    const r = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || label + '를 만들지 못했습니다.');
    try {
      await navigator.clipboard.writeText(`${words}\n${d.url}\n${life} 안에 한 번만 쓸 수 있습니다.`);
      say(/^http:\/\/(localhost|127\.|\[::1\])/.test(d.url)
        ? `${label}를 복사했지만 아직 이 컴퓨터에서만 열립니다. 홈의 시작 안내에서 “직원도 쓸 수 있게 하기”를 먼저 하고, 링크를 새로 복사해 보내세요.`
        : `${label}를 복사했습니다. 카카오톡이나 문자에 붙여넣어(Ctrl+V) 직원에게 보내세요. ${life} 안에 한 번만 쓸 수 있습니다.`);
    } catch {
      // HTTP 접속이거나 브라우저가 복사를 막은 경우
      if (b.nextElementSibling?.matches('[data-invite-url]')) b.nextElementSibling.remove();
      b.insertAdjacentHTML('afterend', `<input data-invite-url readonly aria-label="${label}" value="${esc(d.url)}">`);
      b.nextElementSibling.focus();
      b.nextElementSibling.select();
      say(`아래 ${label}를 직접 복사해 직원에게 전달하세요. ${life} 안에 한 번만 쓸 수 있습니다.`);
    }
  } catch (e) {
    say(e.message);
  } finally {
    b.disabled = false;
  }
}
function resetLinkButton(userId) {
  return `<button type="button" data-reset-link="${esc(userId)}">비밀번호 재설정 링크</button>`;
}
function inviteLinkClick(b) {
  if ('resetLink' in b.dataset) {
    if (confirm('새 비밀번호를 정하는 링크를 만들까요? 발급한 사실은 활동 기록에 남습니다.')) {
      void copyAccountLink(b, '/auth/reset-link', { userId: b.dataset.resetLink }, '비밀번호 재설정 링크', '24시간', '복지온 비밀번호를 다시 정하는 링크입니다. 눌러서 새 비밀번호를 정하세요.');
    }
    return true;
  }
  if (!('inviteLink' in b.dataset)) return false;
  void copyAccountLink(b, '/auth/invite-link', { email: b.dataset.inviteLink }, '가입 링크', '7일', `${data.organization?.name || ''} 복지온 가입 링크입니다. 눌러서 이름과 비밀번호를 정하세요.`.trim());
  return true;
}
// 초대하면 바로 가입 링크까지 복사한다.
async function inviteStaff(b) {
  const email = String(b.email).trim().toLowerCase(), has = () => data.invitations.some(i => i.email.toLowerCase() === email);
  if (has()) return say('이미 초대한 이메일입니다. 아래에서 가입 링크 복사를 누르세요.');
  await action(b);
  if (!has()) return;
  if (!await inviteLinkSupported()) return say('초대했습니다. 가입 링크는 기관에 설치한 복지온에서 복사됩니다.');
  const button = [...document.querySelectorAll('[data-invite-link]')].find(x => x.dataset.inviteLink.toLowerCase() === email);
  if (button) inviteLinkClick(button);
}

function retireButton(m) {
  if (['admin', 'retired'].includes(m.role) || m.user_id === data.user.id) return '';
  return `<button type="button" class="danger" data-member-retire="${esc(m.user_id)}" data-role="${esc(m.role)}" data-name="${esc(m.name)}">퇴직 처리</button>`;
}

// office.js의 공통 submit 처리(data-action)로 전송된다.
function restoreForm(m) {
  if (m.role !== 'retired') return '';
  return `<form data-action="member_restore" class="actions"><input type="hidden" name="userId" value="${esc(m.user_id)}">
    <select name="role" aria-label="${esc(m.name)} 복직 권한">${['staff', 'manager', 'finance'].map(role =>
    `<option value="${role}">${esc(roles[role])}</option>`).join('')}</select><button>복직 처리</button></form>`;
}

async function retireMember(b) {
  const { memberRetire: userId, role: expectedRole, name } = b.dataset;
  busy = true;
  b.disabled = true;
  try {
    const d = await api({ action: 'member_retire', userId, expectedRole });
    await load();
    say(`${name} 님을 퇴직 처리했습니다.` + (d.ownedProjects
      ? ` 담당 사업이 ${d.ownedProjects}개 있습니다. 담당자를 확인해 주세요.` : ''));
  } catch (e) {
    say(e.message);
  } finally {
    busy = false;
    b.disabled = false;
  }
}
function lifecycleClick(b) {
  if (!('memberRetire' in b.dataset)) return false;
  if (confirm(`${b.dataset.name} 님을 퇴직 처리할까요? 이 계정은 기관 자료를 더 볼 수 없게 됩니다. 작성한 문서와 기록은 남습니다.`)) void retireMember(b);
  return true;
}
