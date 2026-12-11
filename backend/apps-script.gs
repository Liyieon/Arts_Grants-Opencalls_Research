/**
 * Team backend for the Open Calls site: user list + favorites, stored in this Google Sheet.
 *
 * Setup (see README「團隊收藏」):
 *   1. Paste this file into Extensions → Apps Script of a new Google Sheet, run setup() once.
 *   2. Project Settings → Script properties: TEAM_PASS (shared with the team), ADMIN_PASS (owner only).
 *   3. Deploy → Web app, execute as Me, access Anyone. Put the /exec URL in site/app.js CONFIG.apiUrl.
 *
 * API: POST text/plain JSON {action, ...}. Passwords travel in the body, never in the URL.
 *   state       {pass}                       → {users (active), favorites: [[userId, itemId], ...]}
 *   toggle      {pass, user, item, on}       → {ok}
 *   admin_get   {admin}                      → {users (all)}
 *   admin_save  {admin, users:[{id?, name, color, active}]} → {users}
 */

const USERS = 'users';
const FAVS = 'favorites';
const COLOR_RX = /^#[0-9a-fA-F]{6}$/;
const ITEM_RX = /^[\w.-]{1,80}$/;
const SEED = [['張揚', '#00ff00'], ['子子', '#00ffff'], ['小連', '#2568ff']];
const MAX_FAILS = 20;            // wrong passwords per 10 minutes before that password is locked (team and admin counted apart)

function setup() {
  const ss = SpreadsheetApp.getActive();
  const users = ss.getSheetByName(USERS) || ss.insertSheet(USERS);
  if (users.getLastRow() === 0) {
    users.appendRow(['id', 'name', 'color', 'active']);
    SEED.forEach(([name, color], i) => users.appendRow(['u' + (i + 1), name, color, true]));
  }
  const favs = ss.getSheetByName(FAVS) || ss.insertSheet(FAVS);
  if (favs.getLastRow() === 0) favs.appendRow(['user_id', 'item_id', 'added_at']);
}

function doGet() {
  return out({ ok: true, service: 'opencalls-team' });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (_) { return out({ ok: false, error: 'bad_request' }); }
  try { return out(handle(req)); } catch (err) { return out({ ok: false, error: String(err.message || err) }); }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle(req) {
  switch (req.action) {
    case 'state':
      checkPass(req.pass, 'TEAM_PASS');
      return { ok: true, users: readUsers().filter(u => u.active), favorites: readFavs() };
    case 'toggle':
      checkPass(req.pass, 'TEAM_PASS');
      return toggle(req);
    case 'admin_get':
      checkPass(req.admin, 'ADMIN_PASS');
      return { ok: true, users: readUsers() };
    case 'admin_save':
      checkPass(req.admin, 'ADMIN_PASS');
      return saveUsers(req.users);
    default:
      throw new Error('unknown_action');
  }
}

function checkPass(given, prop) {
  const expected = PropertiesService.getScriptProperties().getProperty(prop);
  if (!expected) throw new Error('not_configured');
  const cache = CacheService.getScriptCache();
  const key = 'fails_' + prop;
  const fails = Number(cache.get(key) || 0);
  if (fails >= MAX_FAILS) throw new Error('locked');
  if (typeof given !== 'string' || given !== expected) {
    cache.put(key, String(fails + 1), 600);
    throw new Error(prop === 'ADMIN_PASS' ? 'bad_admin' : 'bad_pass');
  }
}

function sheet(name) {
  const s = SpreadsheetApp.getActive().getSheetByName(name);
  if (!s) throw new Error('not_set_up');
  return s;
}

function rows(name) {
  const s = sheet(name);
  const n = s.getLastRow() - 1;
  return n > 0 ? s.getRange(2, 1, n, s.getLastColumn()).getValues() : [];
}

function readUsers() {
  return rows(USERS)
    .filter(r => r[0])
    .map(r => ({ id: String(r[0]), name: String(r[1]), color: COLOR_RX.test(r[2]) ? r[2] : '#000000', active: r[3] === true || r[3] === 'TRUE' }));
}

function readFavs() {
  return rows(FAVS).filter(r => r[0] && r[1]).map(r => [String(r[0]), String(r[1])]);
}

function toggle(req) {
  const user = readUsers().find(u => u.id === req.user && u.active);
  if (!user) throw new Error('unknown_user');
  if (typeof req.item !== 'string' || !ITEM_RX.test(req.item)) throw new Error('bad_item');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const s = sheet(FAVS);
    const data = rows(FAVS);
    const idx = data.findIndex(r => String(r[0]) === user.id && String(r[1]) === req.item);
    if (req.on && idx === -1) s.appendRow([user.id, req.item, new Date()]);
    if (!req.on && idx !== -1) s.deleteRow(idx + 2);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

function saveUsers(list) {
  if (!Array.isArray(list) || list.length > 50) throw new Error('bad_users');
  const existing = new Set(readUsers().map(u => u.id));
  const clean = list.map((u, i) => {
    const name = String(u.name || '').trim().slice(0, 20);
    if (!name) throw new Error('empty_name');
    if (!COLOR_RX.test(u.color)) throw new Error('bad_color');
    const id = existing.has(u.id) ? u.id : 'u' + Date.now().toString(36) + i;
    return [id, name, u.color.toLowerCase(), u.active !== false];
  });
  if (new Set(clean.map(r => r[1])).size !== clean.length) throw new Error('duplicate_name');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const s = sheet(USERS);
    if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, 4).clearContent();
    if (clean.length) s.getRange(2, 1, clean.length, 4).setValues(clean);
    // drop favorites of users that were deleted (deactivated users keep theirs)
    const keep = new Set(clean.map(r => r[0]));
    const f = sheet(FAVS);
    const data = rows(FAVS);
    for (let i = data.length - 1; i >= 0; i--) if (!keep.has(String(data[i][0]))) f.deleteRow(i + 2);
  } finally {
    lock.releaseLock();
  }
  return { ok: true, users: readUsers() };
}
