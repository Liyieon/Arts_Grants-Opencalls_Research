'use strict';

/* Team backend client (Google Apps Script web app, see backend/apps-script.gs).
   Used by app.js (favorites) and the admin page. On localhost, `?mock=1` swaps in an
   in-browser fake with the same API so the UI can be tested without deploying. */
const Team = (() => {
  // Apps Script web-app URL (…/exec), set once after deploying backend/apps-script.gs. Empty = favourites off.
  const API_URL = 'https://script.google.com/macros/s/AKfycbxR1YLVW-d7uvD1PFSSGJe3tLgqGhvDVrNoXh_PF0YPRkWlGmSa0zadfCwp66OqMhqM/exec';
  const LS_PASS = 'oc.teamPass';
  const LS_USER = 'oc.user';
  const COLOR_RX = /^#[0-9a-fA-F]{6}$/;
  const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
  const mock = isLocal && new URLSearchParams(location.search).has('mock');
  let apiUrl = API_URL;

  const ERR = {
    bad_pass: '密語不對，請再試一次。',
    bad_admin: '管理密碼不對。',
    locked: '密碼錯太多次，請 10 分鐘後再試。',
    not_configured: '後台還沒設定密碼（Script properties）。',
    not_set_up: '試算表還沒執行 setup()。',
    unknown_user: '這位使用者已被移除，請重新選擇。',
    network: '連不上收藏伺服器，請稍後再試。',
    duplicate_name: '有兩位使用者同名，請改成不同的名字。',
    empty_name: '每位使用者都要有名字。',
    bad_color: '顏色格式不對。',
    missing_title: '請填標題。',
    bad_url: '原始連結要是 http:// 或 https:// 開頭的網址。',
    missing_type: '請選類型。',
    missing_region: '請選地區。',
    bad_deadline: '截止日格式不對，請用日期選擇器。',
    too_many: '短時間內送出太多筆，請 10 分鐘後再試。',
    bad_submission: '表單內容讀不到，請重新整理再試。',
  };

  function configure(url) { if (url) apiUrl = url; }
  function enabled() { return mock || !!apiUrl; }
  function message(err) { return ERR[err && err.code] || `發生錯誤（${(err && err.code) || err}）。`; }
  function safeColor(c) { return COLOR_RX.test(c) ? c : '#000000'; }

  async function call(action, payload) {
    if (mock) return mockCall(action, payload);
    let res;
    try {
      res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },  // simple request, no CORS preflight
        body: JSON.stringify({ action, ...payload }),
      });
    } catch (e) {
      throw Object.assign(new Error('network'), { code: 'network' });
    }
    const data = await res.json().catch(() => ({ ok: false, error: 'network' }));
    if (!data.ok) throw Object.assign(new Error(data.error), { code: data.error });
    return data;
  }

  /* ── session (this browser) ── */
  const session = {
    get pass() { return localStorage.getItem(LS_PASS) || ''; },
    set pass(v) { v ? localStorage.setItem(LS_PASS, v) : localStorage.removeItem(LS_PASS); },
    get user() { return localStorage.getItem(LS_USER) || ''; },
    set user(v) { v ? localStorage.setItem(LS_USER, v) : localStorage.removeItem(LS_USER); },
  };

  const api = {
    state: pass => call('state', { pass }),
    toggle: (pass, user, item, on) => call('toggle', { pass, user, item, on }),
    submit: (pass, user, sub) => call('submit', { pass, user, sub }),
    adminGet: admin => call('admin_get', { admin }),
    adminSave: (admin, users) => call('admin_save', { admin, users }),
  };

  /* ── local fake (dev only): team pass "demo", admin pass "admin" ── */
  function mockDb() {
    return JSON.parse(localStorage.getItem('oc.mock') || 'null') || {
      users: [
        { id: 'u1', name: '張揚', color: '#00ff00', active: true },
        { id: 'u2', name: '子子', color: '#00ffff', active: true },
        { id: 'u3', name: '小連', color: '#2568ff', active: true },
      ],
      favorites: [],
    };
  }
  async function mockCall(action, p) {
    await new Promise(r => setTimeout(r, 150));
    const db = mockDb();
    const fail = code => { throw Object.assign(new Error(code), { code }); };
    const save = () => localStorage.setItem('oc.mock', JSON.stringify(db));
    if (action === 'state') {
      if (p.pass !== 'demo') fail('bad_pass');
      return { ok: true, users: db.users.filter(u => u.active), favorites: db.favorites };
    }
    if (action === 'toggle') {
      if (p.pass !== 'demo') fail('bad_pass');
      if (!db.users.some(u => u.id === p.user && u.active)) fail('unknown_user');
      db.favorites = db.favorites.filter(([u, i]) => !(u === p.user && i === p.item));
      if (p.on) db.favorites.push([p.user, p.item]);
      save();
      return { ok: true };
    }
    if (action === 'submit') {
      if (p.pass !== 'demo') fail('bad_pass');
      if (!db.users.some(u => u.id === p.user && u.active)) fail('unknown_user');
      const s = p.sub || {};
      if (!s.title) fail('missing_title');
      if (!/^https?:\/\/\S+$/.test(s.url || '')) fail('bad_url');
      if (!s.type) fail('missing_type');
      if (!s.region) fail('missing_region');
      return { ok: true, id: 's' + Date.now().toString(36) };
    }
    if (p.admin !== 'admin') fail('bad_admin');
    if (action === 'admin_get') return { ok: true, users: db.users };
    if (action === 'admin_save') {
      db.users = p.users.map((u, i) => ({ ...u, id: u.id || 'u' + Date.now().toString(36) + i }));
      const keep = new Set(db.users.map(u => u.id));
      db.favorites = db.favorites.filter(([u]) => keep.has(u));
      save();
      return { ok: true, users: db.users };
    }
    return fail('unknown_action');
  }

  return { configure, enabled, message, safeColor, session, ...api, mock };
})();
