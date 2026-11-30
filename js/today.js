// 今天的羅盤：本週學習紀錄與今天最該做的 3 件事。純規則，不可使用任何瀏覽器 API。
import { computeAlerts, taipeiToday, weekdayOf, weekdayLabel, DEFAULT_SETTINGS } from './reminders.js';
import { computeSubAlerts, computeResumeAlerts } from './subs.js';

const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// 記錄一次學習（調高學習能量、寫筆記）
export function withStudy(course, now = new Date()) {
  const today = taipeiToday(now);
  // 舊的「最後學習日」一起留下，不會因為更新而消失
  const prev = course.lastStudiedAt && !course.noReplay ? [taipeiToday(new Date(course.lastStudiedAt))] : [];
  return { ...course, lastStudiedAt: now.toISOString(), studyDays: [...new Set([...(course.studyDays || []), ...prev, today])] };
}

// 記錄某一堂的出席：學習日算在上課那天，不是按按鈕那天
export function withAttendance(course, at, attended) {
  const sessions = course.sessions.map(s => (s.at === at ? { ...s, attended } : s));
  if (!attended) return { ...course, sessions };
  const when = new Date(`${at.length > 10 ? at.slice(0, 16) : at + 'T12:00'}:00+08:00`).toISOString();
  return { ...course, sessions, lastStudiedAt: [course.lastStudiedAt || '', when].sort().pop() };
}

// 這門課有學習的日子
export function studyDates(course) {
  const days = new Set(course.studyDays || []);
  for (const s of course.sessions || []) if (s.attended === true) days.add(s.at.slice(0, 10));
  // 舊資料只有「最後學習日」，至少能點亮那一天（無回放課以出席為準）
  if (course.lastStudiedAt && !course.noReplay) days.add(taipeiToday(new Date(course.lastStudiedAt)));
  return days;
}

// 本週一到週日：哪幾天有學習
export function studyWeek(courses, now = new Date()) {
  const today = taipeiToday(now);
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
  const studied = new Set(courses.flatMap(c => [...studyDates(c)]));
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    return { date, label: weekdayLabel(date), on: date <= today && studied.has(date), today: date === today };
  });
}

// 今天的課是否已經下課（沒填下課時間的，開始後 3 小時算下課）
function sessionOver(session, now, today) {
  if (session.at.slice(0, 10) !== today || session.at.length <= 10) return false;
  const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const t = new Date(now.getTime() + 8 * 3600000).toISOString().slice(11, 16);
  return mins(t) >= (session.endTime ? mins(session.endTime) : mins(session.at.slice(11, 16)) + 180);
}

// 今天最該做的 3 件事：先排急的（今明兩天上課、3 天內扣款、7 天內到期、待確認），不滿 3 件再補近期的
export function todayItems(courses, subs = [], settings = DEFAULT_SETTINGS, now = new Date()) {
  const today = taipeiToday(now);
  const a = computeAlerts(courses, settings, now);
  const items = [];
  const add = (kind, order, days, urgentWithin, more) => items.push({ kind, order, days, urgent: days <= urgentWithin, ...more });
  for (const x of a.sessions) if (!sessionOver(x.session, now, today)) add('session', 0, x.daysUntil, 1, { course: x.course, session: x.session });
  for (const x of computeSubAlerts(subs, now, 14)) add('charge', 1, x.daysUntil, 3, { sub: x.sub, date: x.date });
  for (const x of a.expiring) if (!x.course.preorder) add('expiring', 2, x.daysLeft, 7, { course: x.course });
  for (const x of a.attendance) add('attendance', 3, 0, 0, { course: x.course, session: x.session });
  for (const x of a.launches) if (x.daysUntil <= 0) add('launch', 4, 0, 0, { course: x.course });
  for (const x of computeResumeAlerts(subs, now, 0)) add('resume', 5, 0, 0, { sub: x.sub, date: x.date });
  items.sort((p, q) => q.urgent - p.urgent || p.days - q.days || p.order - q.order || (q.course?.price || 0) - (p.course?.price || 0));
  return { items: items.slice(0, 3), more: items.filter((x, i) => i >= 3 && x.urgent).length };
}
