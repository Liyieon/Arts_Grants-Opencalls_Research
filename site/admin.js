'use strict';

/* User-list editor for the admin page (manage-*.html). The admin password is kept only in
   this tab's sessionStorage and sent in the request body; the backend checks it. */
(() => {
  const $ = s => document.querySelector(s);
  const KEY = 'oc.admin';
  let users = [];

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const status = msg => { $('#status').textContent = msg; };

  function render() {
    $('#rows').innerHTML = users.map((u, i) => `
      <div class="u-row" data-i="${i}">
        <label><span class="visually-hidden">名字</span><input type="text" data-k="name" value="${esc(u.name)}" maxlength="20" required></label>
        <label class="color"><span class="visually-hidden">顏色</span><input type="color" data-k="color" value="${Team.safeColor(u.color)}"><code>${Team.safeColor(u.color)}</code></label>
        <label class="active-cell"><input type="checkbox" data-k="active" ${u.active !== false ? 'checked' : ''}>啟用</label>
        <button type="button" class="btn-raised btn-icon" data-del aria-label="刪除 ${esc(u.name)}">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15"/></svg></button>
      </div>`).join('') || '<p class="muted">目前沒有使用者。</p>';
  }

  async function load(pass) {
    status('載入中…');
    try {
      users = (await Team.adminGet(pass)).users;
      sessionStorage.setItem(KEY, pass);
      $('#login').hidden = true;
      $('#editor').hidden = false;
      render();
      status('');
    } catch (e) {
      sessionStorage.removeItem(KEY);
      status(Team.message(e));
    }
  }

  if (!Team.enabled()) {
    status('收藏功能還沒接上後台（site/team.js 的 API_URL）。');
    $('#login').hidden = true;
    return;
  }

  $('#login').addEventListener('submit', e => { e.preventDefault(); load($('#admin-pass').value); });

  $('#rows').addEventListener('input', e => {
    const row = e.target.closest('.u-row');
    if (!row) return;
    const u = users[row.dataset.i];
    const k = e.target.dataset.k;
    u[k] = k === 'active' ? e.target.checked : e.target.value;
    if (k === 'color') row.querySelector('code').textContent = e.target.value;
  });
  $('#rows').addEventListener('click', e => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    const i = Number(b.closest('.u-row').dataset.i);
    if (!confirm(`刪除「${users[i].name}」？他的收藏也會一起刪除，無法復原。（只想暫時隱藏請取消勾選「啟用」）`)) return;
    users.splice(i, 1);
    render();
    status('已從清單移除，按「儲存變更」後生效。');
  });
  $('#add').addEventListener('click', () => {
    users.push({ name: '', color: '#000000', active: true });
    render();
    $('#rows .u-row:last-child input[type=text]').focus();
  });
  $('#save').addEventListener('click', async () => {
    if (users.some(u => !String(u.name).trim())) { status('每位使用者都要有名字。'); return; }
    const names = users.map(u => String(u.name).trim());
    if (new Set(names).size !== names.length) { status('有兩位使用者同名，請改成不同的名字。'); return; }
    status('儲存中…');
    try {
      users = (await Team.adminSave(sessionStorage.getItem(KEY), users)).users;
      render();
      status(`已儲存，共 ${users.length} 位使用者。`);
    } catch (e) {
      status(Team.message(e));
    }
  });

  const saved = sessionStorage.getItem(KEY);
  if (saved) load(saved);
})();
