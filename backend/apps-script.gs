/**
 * Team backend for the Open Calls site: user list + favorites, stored in this Google Sheet.
 *
 * Setup (see README「團隊收藏」):
 *   1. Paste this file into Extensions → Apps Script of a new Google Sheet, run setup() once.
 *   2. Project Settings → Script properties: TEAM_PASS (shared with the team), ADMIN_PASS (owner only).
 *   3. Deploy → Web app, execute as Me, access Anyone. Put the /exec URL in site/team.js API_URL.
 *      After changing this file: Deploy → Manage deployments → edit → New version (keeps the URL).
 *   4. Optional GH_TOKEN property: fine-grained token, this repo only, "Actions: read and write".
 *      With it a web submission starts the `submissions` workflow at once; without it the hourly run picks it up.
 *
 * API: POST text/plain JSON {action, ...}. Passwords travel in the body, never in the URL.
 *   state       {pass}                       → {users (active), favorites: [[userId, itemId], ...]}
 *   toggle      {pass, user, item, on}       → {ok}
 *   submit      {pass, user, sub:{title, url, ...}} → {ok, id}   (web form; row goes to sheet 人工提交)
 *   admin_get   {admin}                      → {users (all)}
 *   admin_save  {admin, users:[{id?, name, color, active}]} → {users}
 * Public GET (no secrets involved, the site's data is public anyway):
 *   ?action=submissions  → submissions for the GitHub Action (submitter names left out)
 *   ?action=sync[&ref=<commit sha>] → refresh sheets 自動蒐集 / 被阻擋來源 and 人工提交 status from the repo data
 */

const USERS = 'users';
const FAVS = 'favorites';
const COLOR_RX = /^#[0-9a-fA-F]{6}$/;
const ITEM_RX = /^[\w.-]{1,80}$/;
const SEED = [['張揚', '#00ff00'], ['子子', '#00ffff'], ['小連', '#2568ff']];
const MAX_FAILS = 20;            // wrong passwords per 10 minutes before that password is locked (team and admin counted apart)

const REPO = 'Liyieon/Arts_Grants-Opencalls_Research';
const SUBS = '人工提交';
const AUTO = '自動蒐集';
const BLOCKED = '被阻擋來源';
const ITEMS = '_items';          // hidden lookup of every item on the site (id → details), written by syncSheets
const ITEM_HEAD = ['id', '標題', '截止日', '開始日', '類型', '領域', '地區', '資格', '主辦', '金額', '報名費', '連結', '來源'];
// favorites: columns A–C are the record the site reads; D onward are readable details, rewritten on every change
const FAV_HEAD = ['user_id', 'item_id', '收藏時間', '使用者', '標題', '截止日', '狀態', '類型', '領域', '地區', '資格', '主辦', '金額', '連結', '來源'];
const SUB_HEAD = ['id', '提交時間', '提交者', '狀態', '標題', '原始連結', '主辦單位', '類型', '領域', '地區', '資格', '截止日', '金額', '報名費', '摘要', '消息來源'];
const SUB_KEYS = [null, null, null, null, 'title', 'url', 'org', 'type', 'fields', 'region', 'eligibility', 'deadline', 'amount', 'fee', 'summary', 'via'];
// must match scraper/taxonomy.py and scraper/inbox.py
const OPT = {
  type: ['徵件', '補助', '駐村', '合作/委託', '獎項', '展演徵件'],
  fields: ['新媒體', '影像/錄像', '動態影像/動畫', '聲音', '互動/裝置', 'AI/生成', 'XR/沉浸', '科技藝術', '跨域'],
  region: ['台灣', '亞洲', '歐洲', '北美', '全球/線上'],
  eligibility: ['個人', '團體', '學生/青年', '限國籍', '不限'],
  fee: ['免報名費', '需報名費'],
  via: ['Muse 整理', '手動', '其他'],
};
const MAX_SUBMITS = 30;          // web submissions per 10 minutes, whole team

function setup() {
  const ss = SpreadsheetApp.getActive();
  const users = ss.getSheetByName(USERS) || ss.insertSheet(USERS);
  if (users.getLastRow() === 0) {
    users.appendRow(['id', 'name', 'color', 'active']);
    SEED.forEach(([name, color], i) => users.appendRow(['u' + (i + 1), name, color, true]));
  }
  const favs = ss.getSheetByName(FAVS) || ss.insertSheet(FAVS);
  if (favs.getLastRow() === 0) favs.appendRow(FAV_HEAD);
  const subs = ss.getSheetByName(SUBS) || ss.insertSheet(SUBS);
  if (subs.getLastRow() === 0) {
    subs.appendRow(SUB_HEAD);
    subs.setFrozenRows(1);
    subs.getRange('L:L').setNumberFormat('@');   // 截止日 stays text (YYYY-MM-DD), not a Sheets date
  }
  [AUTO, BLOCKED].forEach(n => ss.getSheetByName(n) || ss.insertSheet(n));
  // daily refresh of the data sheets (the GitHub deploy also pings ?action=sync after each update)
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'dailySync')) {
    ScriptApp.newTrigger('dailySync').timeBased().everyDays(1).atHour(9).inTimezone('Asia/Taipei').create();
  }
  syncSheets('main');
}

function dailySync() { syncSheets('main'); }

function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    if (p.action === 'submissions') return out({ ok: true, submissions: exportSubs() });
    if (p.action === 'sync') {
      const ref = /^[0-9a-f]{40}$/.test(p.ref || '') ? p.ref : 'main';
      const cache = CacheService.getScriptCache();
      if (cache.get('sync_' + ref)) return out({ ok: true, skipped: 'recent' });
      cache.put('sync_' + ref, '1', 60);
      return out(syncSheets(ref));
    }
  } catch (err) {
    return out({ ok: false, error: String(err.message || err) });
  }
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
    case 'submit':
      checkPass(req.pass, 'TEAM_PASS');
      return submit(req);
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
    refreshFavDetails();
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
    refreshFavDetails();   // renamed users show their new name
  } finally {
    lock.releaseLock();
  }
  return { ok: true, users: readUsers() };
}

/* ── web submissions (sheet 人工提交) ── */

function cleanSub(sub) {
  if (!sub || typeof sub !== 'object') throw new Error('bad_submission');
  const text = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  const one = (v, list) => (list.indexOf(v) !== -1 ? v : '');
  const many = (v, list) => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(x => list.indexOf(x) !== -1);
  const c = {
    title: text(sub.title, 200), url: text(sub.url, 500), org: text(sub.org, 100),
    type: one(sub.type, OPT.type), fields: many(sub.fields, OPT.fields).join(', '),
    region: one(sub.region, OPT.region), eligibility: many(sub.eligibility, OPT.eligibility).join(', '),
    deadline: text(sub.deadline, 10), amount: text(sub.amount, 80), fee: one(sub.fee, OPT.fee),
    summary: text(sub.summary, 400), via: one(sub.via, OPT.via) || '手動',
  };
  if (!c.title) throw new Error('missing_title');
  if (!/^https?:\/\/[^\s<>"']+$/.test(c.url)) throw new Error('bad_url');
  if (!c.type) throw new Error('missing_type');
  if (!c.region) throw new Error('missing_region');
  if (c.deadline && !/^20\d\d-\d\d-\d\d$/.test(c.deadline)) throw new Error('bad_deadline');
  return c;
}

function submit(req) {
  const user = readUsers().find(u => u.id === req.user && u.active);
  if (!user) throw new Error('unknown_user');
  const c = cleanSub(req.sub);
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('submits') || 0);
  if (n >= MAX_SUBMITS) throw new Error('too_many');
  cache.put('submits', String(n + 1), 600);
  const id = 's' + Date.now().toString(36);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const row = [id, Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm'), user.name, '待收錄']
      .concat(SUB_KEYS.slice(4).map(k => c[k]));
    const s = sheet(SUBS);
    s.appendRow(row);
    s.getRange(s.getLastRow(), 12).setNumberFormat('@').setValue(c.deadline);
  } finally {
    lock.releaseLock();
  }
  dispatchInbox();
  return { ok: true, id };
}

// Start the GitHub `submissions` workflow now, if a token is set. Best effort: the hourly run is the fallback.
function dispatchInbox() {
  const token = PropertiesService.getScriptProperties().getProperty('GH_TOKEN');
  if (!token) return;
  const cache = CacheService.getScriptCache();
  if (cache.get('dispatched')) return;
  cache.put('dispatched', '1', 60);
  try {
    UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/actions/workflows/submissions.yml/dispatches', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
      payload: JSON.stringify({ ref: 'main' }),
    });
  } catch (_) { /* hourly run picks it up */ }
}

function cellText(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd');
  return String(v == null ? '' : v).trim();
}

// Rows the site should carry. To take one off the site: delete the row, or set 狀態 to 刪除.
function exportSubs() {
  const list = [];
  for (const r of rows(SUBS)) {
    const id = cellText(r[0]);
    if (!/^s[0-9a-z]{1,20}$/.test(id) || cellText(r[3]) === '刪除') continue;
    const sub = { id, submitted_at: cellText(r[1]).slice(0, 10) };
    SUB_KEYS.forEach((k, i) => { if (k) sub[k] = cellText(r[i]); });
    list.push(sub);
  }
  return list;
}

/* ── data sheets, rebuilt from the repo's public JSON ── */

function fetchJson(ref, file) {
  const url = 'https://raw.githubusercontent.com/' + REPO + '/' + ref + '/data/' + file;
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('fetch_failed ' + file + ' ' + res.getResponseCode());
  return JSON.parse(res.getContentText());
}

function writeSheet(name, head, body) {
  const s = SpreadsheetApp.getActive().getSheetByName(name) || SpreadsheetApp.getActive().insertSheet(name);
  s.clearContents();
  const all = [head].concat(body);
  s.getRange(1, 1, all.length, head.length).setNumberFormat('@').setValues(all);
  s.setFrozenRows(1);
  s.getRange(1, 1, 1, head.length).setFontWeight('bold');
}

const AUTO_HEAD = ['本週', '狀態', '截止日', '標題', '收藏者', '主辦', '類型', '地區', '領域', '資格', '金額', '報名費', '摘要', '連結', '來源', '首次出現', '最後變更', 'id'];

function dueStatus(deadline, today) {
  return !deadline ? '常態開放' : (deadline < today ? '已截止' : '開放中');
}

/* Spell out every favourite (user name, item title, deadline, tags…) next to its ids, and fill the
   收藏者 column of 自動蒐集. Caller holds the script lock. Items missing from _items (not synced yet,
   or gone from the site) are marked instead of failing. */
function refreshFavDetails() {
  const ss = SpreadsheetApp.getActive();
  const f = ss.getSheetByName(FAVS);
  if (!f) return;
  const names = {};
  readUsers().forEach(u => { names[u.id] = u.name + (u.active ? '' : '（停用）'); });
  const info = {};
  if (ss.getSheetByName(ITEMS)) rows(ITEMS).forEach(r => { if (r[0]) info[String(r[0])] = r; });
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  f.getRange(1, 1, 1, FAV_HEAD.length).setValues([FAV_HEAD]).setFontWeight('bold');
  f.setFrozenRows(1);
  const favs = f.getLastRow() > 1 ? f.getRange(2, 1, f.getLastRow() - 1, 3).getValues() : [];
  const byItem = {};
  const detail = favs.map(r => {
    const uid = String(r[0]); const iid = String(r[1]);
    const who = names[uid] || uid;
    (byItem[iid] = byItem[iid] || []).push(who);
    const it = info[iid];
    if (!it) return [who, '（網站上已沒有這筆，或尚未同步）', '', '', '', '', '', '', '', '', '', ''];
    const due = cellText(it[2]);
    // 使用者 標題 截止日 狀態 類型 領域 地區 資格 主辦 金額 連結 來源
    return [who, it[1], due, dueStatus(due, today), it[4], it[5], it[6], it[7], it[8], it[9], it[11], it[12]];
  });
  if (detail.length) {
    f.getRange(2, 4, detail.length, detail[0].length).setNumberFormat('@').setValues(detail);
    f.getRange(2, 3, detail.length, 1).setNumberFormat('yyyy-mm-dd hh:mm');
  }
  const extra = f.getLastColumn() - FAV_HEAD.length;   // clear leftovers from older layouts
  if (extra > 0 && f.getLastRow() > 0) f.getRange(1, FAV_HEAD.length + 1, f.getLastRow(), extra).clearContent();

  const a = ss.getSheetByName(AUTO);
  if (!a || a.getLastRow() < 2 || cellText(a.getRange(1, AUTO_HEAD.length, 1, 1).getValues()[0][0]) !== 'id') return;
  const ids = a.getRange(2, AUTO_HEAD.length, a.getLastRow() - 1, 1).getValues();
  a.getRange(2, 5, ids.length, 1).setValues(ids.map(r => [(byItem[String(r[0])] || []).join(', ')]));
}

function syncSheets(ref) {
  const data = fetchJson(ref, 'opportunities.json');
  const status = fetchJson(ref, 'sources_status.json');
  const items = data.items || [];
  const week = String(data.generated_at || '').slice(0, 10);
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  const srcName = {};
  (status.sources || []).forEach(s => { srcName[s.id] = s.name; });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // 自動蒐集: scraped items, soonest deadline first, rolling ones last
    const auto = items.filter(it => it.origin !== 'inbox').sort((a, b) =>
      (a.deadline || '9999').localeCompare(b.deadline || '9999') || String(a.title).localeCompare(String(b.title)));
    writeSheet(AUTO,
      AUTO_HEAD,
      auto.map(it => [
        it.first_seen === week ? '新增' : (it.last_changed === week ? '變更' : ''),
        dueStatus(it.deadline, today),
        it.deadline || '', it.title || '', '', it.org || '', it.type || '', it.region || '',
        (it.fields || []).join(', '), (it.eligibility || []).join(', '), it.amount || '', it.fee || '',
        it.summary || '', it.url || '', srcName[it.source_id] || it.source_id || '', it.first_seen || '', it.last_changed || '',
        String(it.id || ''),
      ]));

    // _items: lookup used to spell out favourites (hidden; not meant for reading)
    writeSheet(ITEMS, ITEM_HEAD, items.map(it => [
      String(it.id || ''), it.title || '', it.deadline || '', it.open_date || '', it.type || '',
      (it.fields || []).join(', '), it.region || '', (it.eligibility || []).join(', '), it.org || '',
      it.amount || '', it.fee || '', it.url || '',
      it.origin === 'inbox' ? '人工提交' : (srcName[it.source_id] || it.source_id || ''),
    ]));
    SpreadsheetApp.getActive().getSheetByName(ITEMS).hideSheet();

    // 被阻擋來源: not fetched automatically (manual by design) or failing right now
    const blocked = (status.sources || []).filter(s => s.method === 'manual' || s.error);
    writeSheet(BLOCKED,
      ['來源', '網址', '類別', '地區', '狀況', '原因', '上次成功抓取', '網站上現有筆數', '怎麼辦'],
      blocked.map(s => {
        const count = items.filter(it => it.source_id === s.id).length;
        return [
          s.name, s.url, s.category || '', s.region || '',
          s.method === 'manual' ? '不自動抓' : '抓取失敗',
          s.note || s.error || '', s.last_ok ? String(s.last_ok).slice(0, 10) : '', String(count),
          '定期到網址查看，有新消息用網站「提交消息」送出',
        ];
      }));

    // 人工提交: mark each row by whether the site carries it
    const onSite = new Set(items.filter(it => it.origin === 'inbox').map(it => String(it.id)));
    const s = sheet(SUBS);
    const r = rows(SUBS);
    r.forEach((row, i) => {
      const id = cellText(row[0]);
      const now = cellText(row[3]);
      if (!id || now === '刪除') return;
      const next = onSite.has('inbox-' + id) ? '已收錄' : (now === '已收錄' || now === '已下架' ? '已下架' : now);
      if (next !== now) s.getRange(i + 2, 4).setValue(next);
    });

    refreshFavDetails();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, ref, auto: items.filter(it => it.origin !== 'inbox').length };
}

