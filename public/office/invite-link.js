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

async function copyAccountLink(b, path, body, label, life) {
  b.disabled = true;
  try {
    const r = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || label + '를 만들지 못했습니다.');
    try {
      await navigator.clipboard.writeText(d.url);
      say(`${label}를 복사했습니다. ${life} 안에 한 번만 쓸 수 있습니다. 메신저나 문자로 직원에게 전달하세요.`);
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
      void copyAccountLink(b, '/auth/reset-link', { userId: b.dataset.resetLink }, '비밀번호 재설정 링크', '24시간');
    }
    return true;
  }
  if (!('inviteLink' in b.dataset)) return false;
  void copyAccountLink(b, '/auth/invite-link', { email: b.dataset.inviteLink }, '가입 링크', '7일');
  return true;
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
