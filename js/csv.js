// CSV 匯入／匯出，欄位與「夢想地圖」試算表相同，另加「上課場次」「最後學習日」。

import { LEARN_KINDS, learnKind, courseProgress, taipeiToday } from './reminders.js';

const COLUMNS = [
  ['name', '課程名稱'],
  ['note', '備註'],
  ['teacher', '老師'],
  ['category', '課程分類'],
  ['platform', '上課平台'],
  ['price', '購入金額'],
  ['purchaseDate', '購買日期'],
  ['accessUntil', '觀看權限'],
  ['energy', '學習能量'],
  ['link', '快速傳送門'],
  ['location', '上課地點'],
  ['preorder', '上架狀態'],
  ['launchDate', '預計上架日'],
  ['noReplay', '無回放'],
  ['kind', '學習方式'],
  ['totalCount', '總次數'],
  ['absentCounts', '缺席扣次數'],
  ['payType', '付費方式'],
  ['passStart', '期限開始日'],
  ['passLen', '期限長度'],
  ['sessions', '上課場次'],
  ['lastStudiedAt', '最後學習日']
];

// 支援引號內換行與 "" 跳脫
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(f => f.trim()));
}

// "2026/1/9" → "2026-01-09"
export function normalizeDate(value) {
  const m = String(value || '').trim().match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

// 從備註辨識像「第一周　11/02（一）20:30」「7/18（六）11:00」的上課時間
export function extractSessions(note, purchaseDate) {
  const re = /(?:(第[一二三四五六七八九十\d]+[周週堂])\s*)?(\d{1,2})\/(\d{1,2})\s*[（(][一二三四五六日天][）)]\s*(\d{1,2}):(\d{2})/g;
  const baseYear = Number((purchaseDate || '').slice(0, 4)) || new Date().getFullYear();
  const sessions = [];
  for (const m of String(note || '').matchAll(re)) {
    const md = `${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    let date = `${baseYear}-${md}`;
    if (purchaseDate && date < purchaseDate) date = `${baseYear + 1}-${md}`;
    sessions.push({ at: `${date}T${m[4].padStart(2, '0')}:${m[5]}`, label: m[1] || '' });
  }
  return sessions;
}

// 場次連結（直播網址、教室地圖）：沒寫 http(s):// 的網址自動補上 https://
export function sessionLink(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v.slice(0, 1000);
  return /^[\w-]+(\.[\w-]+)+([\/?#].*)?$/.test(v) ? ('https://' + v).slice(0, 1000) : '';
}

// "2026-11-02 20:30-22:00 第一周 https://…; 2026-11-09 14:00 第二週 @台北市…" ⇄ [{at, endTime, label, link, mode, place}]
// 時間後面可接「-下課時間」；連結放在說明後面；「@」表示實體課，後面接這堂的地點（只寫「@」就用課程的上課地點）
function parseSessionsField(value) {
  return String(value || '').split(/[;；\n]/).map(s => s.trim()).filter(Boolean).map(s => {
    const m = s.match(/^(\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2})(?:[ T](\d{1,2}:\d{2})(?:\s*[-–~～]\s*(\d{1,2}:\d{2}))?)?\s*(.*)$/);
    if (!m) return null;
    const time = m[2] ? 'T' + m[2].padStart(5, '0') : '';
    const endTime = m[3] ? m[3].padStart(5, '0') : '';
    // 「@」前面要有空白（或在最前面），避免把網址裡的 @ 當成地點
    const at = (m[4] || '').match(/^(.*?)(?:(?:^|\s+)@(.*))?$/);
    const rest = at[1].match(/^(.*?)\s*(https?:\/\/\S+)?$/);
    const onsite = at[2] !== undefined;
    return { at: normalizeDate(m[1]) + time, endTime, label: rest[1] || '', link: rest[2] || '', mode: onsite ? 'onsite' : 'online', place: onsite ? at[2].trim() : '' };
  }).filter(Boolean);
}

function formatSessionsField(sessions) {
  return (sessions || []).map(s => `${s.at.replace('T', ' ')}${s.endTime ? '-' + s.endTime : ''}${s.label ? ' ' + s.label : ''}${s.link ? ' ' + s.link : ''}${s.mode === 'onsite' ? ' @' + (s.place || '') : ''}`).join('; ');
}

function normalizeSession(s) {
  const onsite = s.mode === 'onsite';
  return {
    at: s.at,
    label: s.label || '',
    link: sessionLink(s.link),
    mode: onsite ? 'onsite' : 'online',
    place: onsite ? String(s.place || '').trim().slice(0, 200) : '',
    // 下課時間（選填）："HH:MM"，要晚於開始時間
    endTime: /^\d{2}:\d{2}$/.test(s.endTime || '') && String(s.at).length > 10 && s.endTime > String(s.at).slice(11, 16) ? s.endTime : '',
    // 出席紀錄（無回放課用）：true 有出席、false 缺席、null 還沒記錄
    attended: s.attended === true || s.attended === false ? s.attended : null
  };
}

// 付費方式：once 單次購買、pass 買斷期限方案、sub 訂閱制（連到「訂閱」分頁的一筆訂閱）
export const PAY_TYPES = { once: '單次購買', pass: '期限方案', sub: '訂閱制' };
export const PASS_UNITS = { day: '天', month: '個月', year: '年' };

function cleanPayType(v) {
  const s = String(v || '').trim();
  if (PAY_TYPES[s]) return s;
  const hit = Object.entries(PAY_TYPES).find(([, label]) => label === s);
  return hit ? hit[0] : 'once';
}

// 期限方案的到期日（含最後一天）：12/10 起 5 天 → 12/14；1/1 起 1 年 → 12/31
export function passEndDate(start, len, unit) {
  const n = Math.round(Number(len) || 0);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || n < 1) return '';
  const base = new Date(start + 'T00:00:00Z');
  if (unit === 'day') base.setUTCDate(base.getUTCDate() + n);
  else {
    const day = base.getUTCDate();
    base.setUTCDate(1);
    base.setUTCMonth(base.getUTCMonth() + n * (unit === 'year' ? 12 : 1));
    const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
    base.setUTCDate(Math.min(day, last));
  }
  base.setUTCDate(base.getUTCDate() - 1);
  return base.toISOString().slice(0, 10);
}

// 是／否欄位：「是」「募資中」「true」「1」「v」都算是
const truthy = v => v === true || /^(是|募資中|未上架|true|1|v|y|yes|✓)$/i.test(String(v ?? '').trim());

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function normalizeCourse(c, today) {
  // 常被 list.map(normalizeCourse) 呼叫，第二個參數會是索引，不是日期
  if (typeof today !== 'string') today = taipeiToday();
  const now = new Date().toISOString();
  const sessions = (c.sessions || []).filter(s => s && s.at).map(normalizeSession);
  const noReplay = truthy(c.noReplay);
  const preorder = truthy(c.preorder);
  // 學習方式：舊的「無回放」課轉成次數型服務，總次數 = 原本的場次數
  const kindText = String(c.kind || '').trim();
  const kind = LEARN_KINDS[kindText] ? kindText : (Object.entries(LEARN_KINDS).find(([, v]) => v === kindText)?.[0] || learnKind({ noReplay }));
  const totalCount = kind === 'count' ? Math.min(999, Math.max(Math.round(Number(c.totalCount) || 0), c.totalCount ? 0 : sessions.length)) : 0;
  const absentCounts = kind === 'count' && truthy(c.absentCounts);
  // 期限方案沒填到期日時，依開始日與期限自動算
  let accessUntil = normalizeDate(c.accessUntil);
  if (!accessUntil && cleanPayType(c.payType) === 'pass') accessUntil = passEndDate(normalizeDate(c.passStart) || normalizeDate(c.purchaseDate), c.passLen, c.passUnit);
  // 學習能量：自學課自己拉；服務型由出席或時間自動算（= 學到的比例）；募資中固定 0
  let energy = Math.min(100, Math.max(0, Math.round(Number(c.energy) || 0)));
  if (kind !== 'self') energy = courseProgress({ kind, totalCount, absentCounts, noReplay, sessions, accessUntil, purchaseDate: normalizeDate(c.purchaseDate), payType: cleanPayType(c.payType), passStart: normalizeDate(c.passStart) }, today).learned;
  if (preorder) energy = 0;
  return {
    id: c.id || newId(),
    name: String(c.name || '').trim(),
    note: String(c.note || '').trim(),
    teacher: String(c.teacher || '').trim(),
    category: String(c.category || '').trim(),
    platform: String(c.platform || '').trim(),
    price: Math.max(0, Number(String(c.price ?? 0).replace(/[^\d.]/g, '')) || 0),
    purchaseDate: normalizeDate(c.purchaseDate),
    accessUntil,
    energy,
    link: String(c.link || '').trim(),
    location: String(c.location || '').trim().slice(0, 200),
    preorder,
    launchDate: normalizeDate(c.launchDate),
    noReplay,
    kind,
    totalCount,
    absentCounts,
    payType: cleanPayType(c.payType),
    // 期限方案：從 passStart 起 passLen 個 passUnit（到期日寫在 accessUntil）
    passStart: normalizeDate(c.passStart),
    passLen: Math.min(9999, Math.max(0, Math.round(Number(c.passLen) || 0))),
    passUnit: PASS_UNITS[c.passUnit] ? c.passUnit : 'day',
    // 訂閱制：連到哪一筆訂閱（金額與到期日由 APP 依訂閱自動同步）
    subId: String(c.subId || ''),
    // 釘選：課程列表一律排在最前面
    pinned: c.pinned === true,
    // 有學習的日子（YYYY-MM-DD），首頁本週紀錄用
    studyDays: [...new Set((Array.isArray(c.studyDays) ? c.studyDays : []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort().slice(-800),
    sessions,
    lastStudiedAt: c.lastStudiedAt || null,
    createdAt: c.createdAt || now,
    updatedAt: c.updatedAt || now
  };
}

// 「5 天」「3 個月」「1 年」→ { passLen, passUnit }
function parsePassLen(value) {
  const m = String(value || '').match(/(\d+)\s*(天|日|個?月|年)?/);
  if (!m) return { passLen: 0, passUnit: 'day' };
  const unit = !m[2] || /天|日/.test(m[2]) ? 'day' : m[2] === '年' ? 'year' : 'month';
  return { passLen: Number(m[1]), passUnit: unit };
}

export function csvToCourses(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map(h => h.trim());
  const index = Object.fromEntries(COLUMNS.map(([key, label]) => [key, header.indexOf(label)]));
  if (index.name < 0) throw new Error('找不到「課程名稱」欄位，請確認是夢想地圖的 CSV。');
  return rows.slice(1).map(r => {
    const get = key => (index[key] >= 0 ? (r[index[key]] || '') : '').trim();
    const purchaseDate = normalizeDate(get('purchaseDate'));
    const sessions = index.sessions >= 0
      ? parseSessionsField(get('sessions'))
      : extractSessions(get('note'), purchaseDate);
    const course = normalizeCourse({
      name: get('name').replace(/\s+/g, ' '),
      note: get('note'),
      teacher: get('teacher'),
      category: get('category'),
      platform: get('platform'),
      price: get('price'),
      purchaseDate,
      accessUntil: get('accessUntil'),
      energy: get('energy'),
      link: get('link'),
      location: get('location'),
      preorder: get('preorder'),
      launchDate: get('launchDate'),
      noReplay: get('noReplay'),
      kind: get('kind'),
      totalCount: get('totalCount'),
      absentCounts: get('absentCounts'),
      payType: get('payType'),
      passStart: get('passStart'),
      ...parsePassLen(get('passLen')),
      sessions,
      lastStudiedAt: get('lastStudiedAt') || null
    });
    // CSV 沒有的欄位不放進結果，合併時才會保留原本的設定
    for (const key of ['preorder', 'launchDate', 'noReplay', 'payType', 'passStart', 'kind', 'totalCount', 'absentCounts']) if (index[key] < 0) delete course[key];
    if (index.passLen < 0) { delete course.passLen; delete course.passUnit; }
    return course;
  }).filter(c => c.name);
}

export function coursesToCsv(courses) {
  const quote = v => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [COLUMNS.map(([, label]) => label).join(',')];
  for (const c of courses) {
    lines.push(COLUMNS.map(([key]) => {
      if (key === 'sessions') return quote(formatSessionsField(c.sessions));
      if (key === 'purchaseDate' || key === 'accessUntil' || key === 'launchDate') return quote((c[key] || '').replace(/-/g, '/'));
      if (key === 'preorder') return c.preorder ? '募資中' : '';
      if (key === 'noReplay') return c.noReplay ? '是' : '';
      if (key === 'kind') return LEARN_KINDS[c.kind] || LEARN_KINDS.self;
      if (key === 'totalCount') return c.kind === 'count' ? c.totalCount : '';
      if (key === 'absentCounts') return c.kind === 'count' && c.absentCounts ? '是' : '';
      if (key === 'payType') return PAY_TYPES[c.payType] || PAY_TYPES.once;
      if (key === 'passStart') return quote(c.payType === 'pass' ? (c.passStart || '').replace(/-/g, '/') : '');
      if (key === 'passLen') return quote(c.payType === 'pass' && c.passLen ? `${c.passLen} ${PASS_UNITS[c.passUnit] || '天'}` : '');
      if (key === 'lastStudiedAt') return quote((c.lastStudiedAt || '').slice(0, 10));
      return quote(c[key]);
    }).join(','));
  }
  return '﻿' + lines.join('\r\n');
}

// 以「課程名稱＋購買日期」比對，既有課程保留 id、場次與最後學習日
export function mergeImport(existing, incoming) {
  const key = c => `${c.name.replace(/\s+/g, ' ').trim()}|${c.purchaseDate}`;
  const byKey = new Map(existing.map(c => [key(c), c]));
  let added = 0, updated = 0;
  const result = incoming.map(c => {
    const old = byKey.get(key(c));
    if (!old) { added++; return c; }
    updated++;
    const sessions = [...old.sessions];
    for (const s of c.sessions) if (!sessions.some(o => o.at === s.at)) sessions.push(s);
    // 既有場次（含出席紀錄）保留；無回放課的學習能量會依出席重新計算
    return normalizeCourse({
      ...c,
      id: old.id,
      location: c.location || old.location || '',
      // 舊版 CSV 沒有這些欄位時，保留原本的設定
      preorder: 'preorder' in c ? c.preorder : old.preorder,
      launchDate: 'launchDate' in c ? c.launchDate : old.launchDate,
      noReplay: 'noReplay' in c ? c.noReplay : old.noReplay,
      kind: 'kind' in c ? c.kind : old.kind,
      totalCount: 'totalCount' in c ? c.totalCount : old.totalCount,
      absentCounts: 'absentCounts' in c ? c.absentCounts : old.absentCounts,
      // CSV 不含訂閱連結：原本是訂閱制的課維持連結；期限方案欄位沒有就保留原本的
      payType: old.payType === 'sub' ? 'sub' : ('payType' in c ? c.payType : old.payType),
      subId: old.subId,
      pinned: old.pinned,
      studyDays: old.studyDays,
      price: old.payType === 'sub' ? old.price : c.price,
      accessUntil: old.payType === 'sub' ? old.accessUntil : c.accessUntil,
      passStart: 'passStart' in c ? c.passStart : old.passStart,
      passLen: 'passLen' in c ? c.passLen : old.passLen,
      passUnit: 'passUnit' in c ? c.passUnit : old.passUnit,
      sessions,
      lastStudiedAt: c.lastStudiedAt || old.lastStudiedAt,
      createdAt: old.createdAt,
      updatedAt: new Date().toISOString()
    });
  });
  return { courses: result, added, updated };
}
