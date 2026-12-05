/** Account actions use the same private session and CSRF boundary as archives. */
export function initAccount({state, request, onUpdate, onDeleted}) {
  const $ = selector => document.querySelector(selector);
  const dialog = $('#account-dialog');
  let busy = false;
  const feedback = (id, text) => { $(id).textContent = text; };
  function download(data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}));
    const a = document.createElement('a');
    a.href = url; a.download = `知见地图-个人档案-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function perform(statusId, action) {
    if (busy) return;
    busy = true; dialog.setAttribute('aria-busy', 'true');
    dialog.querySelectorAll('[type=submit],#account-export').forEach(button => {button.disabled = true;});
    feedback(statusId, '正在处理…');
    const userId = state.user?.id;
    try { await action(userId); }
    catch (error) { if (state.user?.id === userId) feedback(statusId, error.message); }
    finally {
      busy = false; dialog.removeAttribute('aria-busy');
      dialog.querySelectorAll('[type=submit],#account-export').forEach(button => {button.disabled = false;});
    }
  }
  $('#account-settings').onclick = () => {
    if (!state.user) return;
    $('#profile-name').value = state.user.displayName;
    $('#profile-username').textContent = state.user.username;
    dialog.querySelectorAll('[role=status]').forEach(element => {element.textContent = '';});
    $('#account-delete-section').open = false;
    dialog.showModal(); $('#profile-name').focus();
  };
  $('#account-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    $('#password-form').reset(); $('#account-delete-form').reset();
    if (state.user) $('#account-settings').focus();
  });
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('button,input,summary,a[href]')].filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
    if (event.shiftKey && document.activeElement === controls[0]) {event.preventDefault();controls.at(-1)?.focus();}
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) {event.preventDefault();controls[0]?.focus();}
  });
  $('#profile-form').onsubmit = event => {
    event.preventDefault();
    const displayName = $('#profile-name').value.trim();
    if (!displayName || Array.from(displayName).length > 40) return feedback('#profile-feedback', '称呼需为 1–40 个字符。');
    perform('#profile-feedback', async userId => {
      const result = await request('/api/auth/profile', {method: 'PATCH', body: {displayName}});
      if (state.user?.id !== userId) return;
      onUpdate(result); feedback('#profile-feedback', '称呼已保存。');
    });
  };
  $('#password-form').onsubmit = event => {
    event.preventDefault();
    const currentPassword = $('#account-current-password').value, newPassword = $('#account-new-password').value;
    if ([currentPassword, newPassword].some(value => Array.from(value).length < 12 || Array.from(value).length > 128)) return feedback('#password-feedback', '密码需为 12–128 个字符。');
    perform('#password-feedback', async userId => {
      const result = await request('/api/auth/password', {method: 'POST', body: {currentPassword, newPassword}});
      if (state.user?.id !== userId) return;
      onUpdate(result); $('#password-form').reset(); feedback('#password-feedback', '密码已更新，其他登录会话已退出。');
    });
  };
  $('#account-export').onclick = () => perform('#account-data-feedback', async userId => {
    const data = await request('/api/account/export');
    if (state.user?.id !== userId) return;
    download(data); feedback('#account-data-feedback', `已导出 ${data.records.length} 份档案。文件包含问题与处境，请妥善保存。`);
  });
  $('#account-delete-form').onsubmit = event => {
    event.preventDefault();
    if (!$('#account-delete-confirm').checked) return feedback('#account-delete-feedback', '请先确认删除账号及全部档案。');
    const password = $('#account-delete-password').value;
    if (Array.from(password).length < 12 || Array.from(password).length > 128) return feedback('#account-delete-feedback', '请填写当前密码。');
    perform('#account-delete-feedback', async () => {
      await request('/api/auth/account', {method: 'DELETE', body: {password, confirm: 'DELETE'}});
      onDeleted();
    });
  };
}
