// 提醒規則：網頁與 GitHub Actions 推播腳本共用，不可使用任何瀏覽器 API。

export const DEFAULT_SETTINGS = {
  expiryNotifyDays: [30, 7, 3, 1, 0], // 到期前第幾天推播
  staleDays: 14,                      // 超過幾天沒學習算「久未學習」
  staleDigestWeekday: 1,              // 每週哪天推播久未學習摘要（0=週日）
  sessionNotify: true,                // 上課當天與前一天推播
  subNotifyDays: [3, 0],              // 訂閱扣款前第幾天推播
  rates: { USD: 32.5, EUR: 35, JPY: 0.21, CNY: 4.5, HKD: 4.2 }, // 1 單位外幣 = 幾元新台幣
  ratesAuto: true,                    // 自動更新匯率
  ratesUpdatedAt: '',                 // 上次自動更新時間（ISO）
  travelMode: ''                      // 實體課導航的交通方式：'' Google 預設、transit、driving、walking、bicycling
};

export const TRAVEL_MODES = [
  ['', 'Google 預設'], ['transit', '🚇 大眾運輸'], ['driving', '🚗 開車'], ['walking', '🚶 步行'], ['bicycling', '🚲 自行車']
];

// 實體課的上課地點：場次自己填的優先，沒填就用課程的「上課地點」；直播課回傳空字串
export const isOnsite = session => session?.mode === 'onsite';
export const sessionPlace = (course, session) => (isOnsite(session) ? (session.place || course.location || '').trim() : '');

// Google 地圖連結（不需要 API 金鑰）：導航（從目前位置出發）與查看地點
export function mapsDirUrl(place, travelMode = '') {
  const mode = TRAVEL_MODES.some(([v]) => v && v === travelMode) ? `&travelmode=${travelMode}` : '';
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}${mode}`;
}
export const mapsSearchUrl = place => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

// 以台灣時間取得今天 YYYY-MM-DD
export function taipeiToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
}

export function dayDiff(from, to) {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
}

export function weekdayOf(dateStr) {
  return new Date(dateStr + 'T00:00:00Z').getUTCDay();
}

export function weekdayLabel(dateStr) {
  return WEEKDAYS[weekdayOf(dateStr)];
}

// "2026-11-02T20:30" → "11/02（一）20:30"；有結束時間 → "11/02（一）20:30–22:00"
export function formatSession(at, endTime = '') {
  const d = at.slice(0, 10);
  const time = at.length > 10 ? ' ' + sessionTime(at, endTime) : '';
  return `${d.slice(5, 7)}/${d.slice(8, 10)}（${weekdayLabel(d)}）${time}`.trim();
}

// 上課時段文字："20:30" 或 "20:30–22:00"
export function sessionTime(at, endTime = '') {
  if (!at || at.length <= 10) return '';
  const start = at.slice(11, 16);
  return endTime && endTime > start ? `${start}–${endTime}` : start;
}

export function daysLeft(course, today) {
  return course.accessUntil ? dayDiff(today, course.accessUntil) : null;
}

// 無回放課：每一堂的日期都過了（今天的課還沒結束不算）
export const noReplayEnded = (course, today) =>
  !!course.noReplay && (course.sessions || []).length > 0 && course.sessions.every(s => s.at.slice(0, 10) < today);

// 無回放課的出席統計
export function attendanceOf(course) {
  const list = course.sessions || [];
  return {
    total: list.length,
    attended: list.filter(s => s.attended === true).length,
    absent: list.filter(s => s.attended === false).length
  };
}

export function courseStatus(course, today) {
  // 募資中、還沒上架
  if (course.preorder) return 'preorder';
  const kind = learnKind(course);
  // 次數型服務：次數用完就算完成；無回放課上完最後一堂也算結束（缺席沒有回放可補）
  if (kind === 'count') {
    const p = courseProgress(course, today);
    if ((p.total && p.used >= p.total) || noReplayEnded(course, today)) return 'done';
    if (!course.noReplay && daysLeft(course, today) !== null && daysLeft(course, today) < 0) return 'expired';
    return p.used ? 'inProgress' : 'notStarted';
  }
  // 期間型服務：期間結束就算完成
  if (kind === 'period') {
    const p = courseProgress(course, today);
    if (p.end && today > p.end) return 'done';
    return p.days ? 'inProgress' : 'notStarted';
  }
  const left = daysLeft(course, today);
  if (left !== null && left < 0) return 'expired';
  if ((course.energy || 0) >= 100) return 'done';
  if (!course.energy) return 'notStarted';
  return 'inProgress';
}

// 期限方案還沒開始
export const passNotStarted = (course, today) => course.payType === 'pass' && !!course.passStart && course.passStart > today;

// 期限方案的進度：第幾天／共幾天
export function passProgress(course, today) {
  if (course.payType !== 'pass' || !course.accessUntil) return null;
  const start = course.passStart || course.purchaseDate;
  if (!start) return null;
  const total = dayDiff(start, course.accessUntil) + 1;
  const used = Math.min(total, Math.max(0, dayDiff(start, today) + 1));
  return { start, end: course.accessUntil, total, used, left: Math.max(0, dayDiff(today, course.accessUntil)) };
}

// 學習方式：自學課（自己拉能量）、次數型服務（N 次教練、諮詢、上課）、期間型服務（月票、陪跑）
export const LEARN_KINDS = { self: '自學課', count: '次數型服務', period: '期間型服務' };
export const learnKind = course => (LEARN_KINDS[course.kind] ? course.kind : course.noReplay ? 'count' : 'self');

// 進度：completion 完成度（服務用掉多少）、learned 學到的比例（學習能量）、missed 缺席又扣掉的比例、rate 出席率（只算已發生的）
export function courseProgress(course, today) {
  const kind = learnKind(course);
  if (kind === 'count') {
    const a = attendanceOf(course);
    const total = Math.max(Number(course.totalCount) || 0, a.total);
    // 缺席扣次數：服務規定要扣，或是沒有回放（那堂的內容補不回來）
    const lost = course.absentCounts || course.noReplay ? a.absent : 0;
    const used = Math.min(total, a.attended + lost);
    const pct = n => (total ? Math.round(n / total * 100) : 0);
    return { kind, total, used, attended: a.attended, absent: a.absent, lost, completion: pct(used), learned: pct(Math.min(a.attended, total)), missed: pct(lost),
      rate: a.attended + a.absent ? Math.round(a.attended / (a.attended + a.absent) * 100) : null };
  }
  if (kind === 'period') {
    const start = (course.payType === 'pass' && course.passStart) || course.purchaseDate;
    const end = course.accessUntil;
    if (!start || !end || end < start) return { kind, completion: 0, learned: 0, days: 0, total: 0 };
    const total = dayDiff(start, end) + 1;
    const days = Math.min(total, Math.max(0, dayDiff(start, today) + 1));
    const completion = Math.round(days / total * 100);
    return { kind, start, end, days, total, completion, learned: completion };
  }
  return { kind, completion: course.energy || 0, learned: course.energy || 0 };
}

// 還需要「自己找時間學」的課：只有自學課；募資中、無回放、服務型都不催「久未學習」
export const isSelfPaced = course => learnKind(course) === 'self' && !course.preorder && !course.noReplay;

export function upcomingSessions(course, today) {
  return (course.sessions || [])
    .filter(s => s.at && s.at.slice(0, 10) >= today)
    .sort((a, b) => a.at.localeCompare(b.at));
}

// 30 天內到期、還沒學完的課：每天大約要學幾 %（含今天）；不適用時為 null
export function dailyPace(course, today) {
  const left = daysLeft(course, today);
  const rest = 100 - (course.energy || 0);
  if (!isSelfPaced(course) || passNotStarted(course, today) || left === null || left < 0 || left > 30 || rest <= 0) return null;
  return { left, rest, perDay: Math.ceil(rest / (left + 1)) };
}

export function idleDays(course, today) {
  // 從「可以開始學」的那天算：募資課的上架日、期限方案的開始日（比購買日晚的話）
  const start = [course.purchaseDate, course.launchDate, course.payType === 'pass' ? course.passStart : '']
    .filter(d => d && d <= today).sort().pop() || course.purchaseDate;
  const last = (course.lastStudiedAt || '').slice(0, 10) || start;
  return last ? dayDiff(last, today) : null;
}

// 網頁「提醒」頁面用：範圍較寬的清單
export function computeAlerts(courses, settings = DEFAULT_SETTINGS, now = new Date()) {
  const today = taipeiToday(now);
  const expiring = [];
  const sessions = [];
  const stale = [];
  const launches = [];   // 募資課：預計上架日 30 天內或已過
  const attendance = []; // 無回放課：過去 14 天內還沒記錄出席的場次
  for (const c of courses) {
    const left = daysLeft(c, today);
    const unfinished = (c.energy || 0) < 100;
    // 期間型服務到期就是用完，不算「快到期還沒看完」；次數型服務到期前還有次數沒用，要提醒
    const notDone = learnKind(c) === 'count' ? courseProgress(c, today).completion < 100 : unfinished;
    if (!c.noReplay && learnKind(c) !== 'period' && left !== null && left >= 0 && left <= 30 && notDone) expiring.push({ course: c, daysLeft: left });
    for (const s of upcomingSessions(c, today)) {
      const until = dayDiff(today, s.at.slice(0, 10));
      if (until <= 14) sessions.push({ course: c, session: s, daysUntil: until });
    }
    if (c.preorder && c.launchDate) {
      const until = dayDiff(today, c.launchDate);
      if (until <= 30) launches.push({ course: c, daysUntil: until });
    }
    if (learnKind(c) === 'count') {
      for (const s of c.sessions || []) {
        const ago = dayDiff(s.at.slice(0, 10), today);
        if (s.attended === null || s.attended === undefined) {
          if (ago >= 1 && ago <= 14) attendance.push({ course: c, session: s, daysAgo: ago });
        }
      }
    }
    const idle = idleDays(c, today);
    if (isSelfPaced(c) && !passNotStarted(c, today) && unfinished && (left === null || left >= 0) && idle !== null && idle >= settings.staleDays) {
      stale.push({ course: c, idleDays: idle });
    }
  }
  expiring.sort((a, b) => a.daysLeft - b.daysLeft);
  sessions.sort((a, b) => a.session.at.localeCompare(b.session.at));
  stale.sort((a, b) => (b.course.price || 0) - (a.course.price || 0));
  launches.sort((a, b) => a.daysUntil - b.daysUntil);
  attendance.sort((a, b) => b.session.at.localeCompare(a.session.at));
  return { today, expiring, sessions, stale, launches, attendance };
}

// 推播腳本用：只挑「今天該發」的通知，每天執行一次不會重複轟炸
export function computePushMessages(courses, settings = DEFAULT_SETTINGS, now = new Date()) {
  const { today, expiring, sessions, stale, launches } = computeAlerts(courses, settings, now);
  const messages = [];

  // 短期方案（7 天以內）開始前一天：提醒空出時間
  for (const c of courses) {
    const p = passProgress(c, today);
    if (!p || p.total > 7 || dayDiff(today, p.start) !== 1) continue;
    messages.push({
      tag: `pass-${c.id}-${p.start}`,
      title: '⏱ 明天開始的課程方案',
      body: `《${c.name}》明天開始，共 ${p.total} 天（到 ${p.end.replace(/-/g, '/')}），記得空出時間！`
    });
  }

  // 募資課預計上架日當天
  for (const { course, daysUntil } of launches) {
    if (daysUntil !== 0) continue;
    messages.push({
      tag: `launch-${course.id}-${course.launchDate}`,
      title: '🎁 募資課程預計今天上架',
      body: `《${course.name}》預計今天上架，去看看吧！上架後記得在 APP 按「已上架」。`
    });
  }

  for (const { course, daysLeft: left } of expiring) {
    if (!settings.expiryNotifyDays.includes(left)) continue;
    messages.push({
      tag: `expiry-${course.id}-${left}`,
      title: left === 0 ? '⏰ 今天是觀看權限最後一天' : `⏰ 觀看權限剩 ${left} 天`,
      body: `《${course.name}》到期日 ${course.accessUntil.replace(/-/g, '/')}，目前學習能量 ${course.energy || 0}%`
    });
  }

  if (settings.sessionNotify) {
    for (const { course, session, daysUntil } of sessions) {
      if (daysUntil > 1) continue;
      const time = sessionTime(session.at, session.endTime);
      const place = sessionPlace(course, session);
      const where = place ? `\n📍 ${place}，記得預留交通時間` : (isOnsite(session) ? '\n📍 實體課，記得預留交通時間' : '');
      messages.push({
        tag: `session-${course.id}-${session.at}`,
        title: daysUntil === 0 ? '📅 今天要上課' : '📅 明天要上課',
        body: `《${course.name}》${session.label ? session.label + ' ' : ''}${time}`.trim() + where
      });
    }
  }

  if (stale.length && weekdayOf(today) === Number(settings.staleDigestWeekday)) {
    const names = stale.slice(0, 3).map(s => `《${s.course.name}》`).join('、');
    messages.push({
      tag: `stale-${today}`,
      title: '🌱 這些課程在等你回來',
      body: `有 ${stale.length} 門課超過 ${settings.staleDays} 天沒學習：${names}${stale.length > 3 ? ' 等' : ''}`
    });
  }

  return messages;
}
