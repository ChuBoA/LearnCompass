// 規則測試：瀏覽器（tests/index.html）與 GitHub Actions（node --test）共用，不可使用瀏覽器 API。
import * as S from '../js/subs.js';
import * as C from '../js/csv.js';
import * as R from '../js/reminders.js';
import * as T from '../js/today.js';
import { shouldSend, tooEarly } from '../scripts/push-guard.mjs';

export function equal(actual, expected, what = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what} 應為 ${e}，實際是 ${a}`);
}

const TODAY = '2026-11-30';
const RATES = { USD: 30, EUR: 35, JPY: 0.2, CNY: 4.5, HKD: 4 };
const sub = (period, more = {}) => S.normalizeSub({
  name: '測試', cycle: 'month', every: 1, currency: 'TWD', feePct: 0, price: 100,
  periods: [].concat(period).map(p => ({ price: 100, currency: 'TWD', feePct: 0, ...p })), ...more
});
const total = s => S.paidSummary(s, TODAY, RATES).total;
const hist = s => S.chargeHistory(s, TODAY, RATES).map(h => [h.date, h.kind, h.actual]);
const at = (d, h = 3) => new Date(`${d}T0${h}:00:00Z`);

const sameDay = charges => sub({ start: '2026-10-10', ext: [{ type: 'buy', date: '2026-11-10', until: '2027-01-10', amount: 300 }] }, { charges });

export const tests = [
  ['同日扣款與加購：舊紀錄只算在自動扣款', () => {
    const s = sameDay([{ date: '2026-11-10', twd: 105 }]);
    equal(hist(s), [['2026-10-10', 'charge', null], ['2026-11-10', 'charge', 105], ['2026-11-10', 'buy', null]]);
    equal(total(s), 505);
  }],
  ['同日扣款與加購：兩筆實際金額分開保存', () => {
    const s = sameDay([{ date: '2026-11-10', twd: 105 }, { date: '2026-11-10', key: 'buy', twd: 310 }]);
    equal(total(S.normalizeSub(JSON.parse(JSON.stringify(s)))), 515);
  }],
  ['同日兩次加購：實際金額各自獨立', () => {
    const s = sub({ start: '2026-11-01', ext: [1, 2].map(n => ({ type: 'buy', date: '2026-11-05', until: `2027-0${n}-01`, amount: 100 * n })) },
      { charges: [{ date: '2026-11-05', key: 'buy', twd: 111 }, { date: '2026-11-05', key: 'buy2', twd: 222 }] });
    equal(total(s), 433);
  }],
  ['只有加購那天的舊紀錄：算在加購', () => {
    const s = sub({ start: '2026-11-01', ext: [{ type: 'buy', date: '2026-11-05', until: '2027-01-01', amount: 100 }] }, { charges: [{ date: '2026-11-05', twd: 111 }] });
    equal(total(s), 211);
  }],
  ['每期預估不受加購金額影響', () => {
    equal(S.chargeTwd(sameDay([{ date: '2026-11-10', twd: 105 }, { date: '2026-11-10', key: 'buy', twd: 900 }]), RATES), 105);
    equal(S.actualCount(sameDay([{ date: '2026-11-10', key: 'buy', twd: 900 }])), 0);
  }],
  ['各段幣別不同：各自用自己的匯率', () => {
    equal(total(sub([{ start: '2026-08-01', end: '2026-08-15', endType: 'cancel', price: 10, currency: 'USD', feePct: 0 }, { start: '2026-11-01', price: 200 }])), 500);
  }],
  ['提前取消：已付的效期照常', () => {
    const s = sub({ start: '2026-11-10', end: '2026-11-20', endType: 'cancel' });
    equal([S.accessEnd(s), S.subStatus(s, TODAY), S.willRenew(s, TODAY), S.nextCharge(s, TODAY)], ['2026-12-10', 'active', false, null]);
  }],
  ['疊加下訂：下次扣款延到新的到期日', () => equal(S.nextCharge(sub({ start: '2026-11-10', ext: [{ type: 'buy', date: '2026-11-20', until: '2027-03-10', amount: 300 }] }), TODAY), '2027-03-10')],
  ['序號贈送：下次扣款往後延、不算付款', () => {
    const s = sub({ start: '2026-11-10', ext: [{ type: 'gift', date: '2026-11-20', days: 30 }] });
    equal([S.nextCharge(s, TODAY), total(s), S.periodStats(s, TODAY, RATES).giftDays], ['2027-01-09', 100, 30]);
  }],
  ['月底扣款：1/31 → 2/28 → 3/31', () => {
    const s = sub({ start: '2026-01-31' });
    equal(S.chargeHistory(s, '2026-04-01', RATES).map(h => h.date), ['2026-01-31', '2026-02-28', '2026-03-31']);
  }],
  ['暫停後恢復：暫停期間不扣款', () => {
    const s = sub([{ start: '2026-06-01', end: '2026-07-15', endType: 'pause' }, { start: '2026-10-05' }]);
    equal(S.chargeHistory(s, TODAY, RATES).map(h => h.date), ['2026-06-01', '2026-07-01', '2026-10-05', '2026-11-05']);
  }],
  ['期限方案到期日', () => equal([C.passEndDate('2026-12-10', 5, 'day'), C.passEndDate('2026-01-01', 1, 'year'), C.passEndDate('2026-12-10', 0, 'day')], ['2026-12-14', '2026-12-31', ''])],
  ['CSV 匯出再匯入：欄位不變', () => {
    const c = C.normalizeCourse({ name: '課,"程"', price: 100, purchaseDate: '2026-11-01', location: '台北', payType: 'pass', passStart: '2026-11-02', passLen: 3, passUnit: 'month',
      sessions: [{ at: '2026-12-01T19:00', endTime: '21:00', label: '一', mode: 'onsite', place: '華山' }, { at: '2026-12-02T20:00', label: '二', link: 'https://x.com/@a' }] });
    const b = C.csvToCourses(C.coursesToCsv([c]))[0];
    for (const k of ['name', 'price', 'purchaseDate', 'accessUntil', 'location', 'payType', 'passStart', 'passLen', 'passUnit', 'sessions']) equal(b[k], c[k], k);
  }],
  ['舊 CSV 匯入：保留釘選、募資、出席與訂閱連結', () => {
    const old = C.normalizeCourse({ name: 'A', purchaseDate: '2026-11-01', price: 5, pinned: true, payType: 'sub', subId: 's1', noReplay: true, sessions: [{ at: '2026-11-02T10:00', attended: true }] });
    const m = C.mergeImport([old], C.csvToCourses('課程名稱,購買日期\nA,2026/11/01')).courses[0];
    for (const k of ['id', 'pinned', 'payType', 'subId', 'noReplay', 'price', 'energy', 'sessions']) equal(m[k], old[k], k);
  }],
  ['募資與無回放：不催久未學習', () => {
    const base = { purchaseDate: '2026-01-01' };
    equal(R.computeAlerts([{ preorder: true }, { noReplay: true }].map(x => C.normalizeCourse({ name: 'x', ...base, ...x })), R.DEFAULT_SETTINGS, at(TODAY)).stale.length, 0);
  }],
  ['快到期的課：每天要學幾 %', () => {
    const p = o => R.dailyPace(C.normalizeCourse({ name: 'x', purchaseDate: '2026-01-01', ...o }), TODAY)?.perDay ?? null;
    equal([p({ energy: 45, accessUntil: '2026-12-04' }), p({ energy: 70, accessUntil: TODAY }), p({ energy: 99, accessUntil: '2026-12-30' })], [11, 30, 1]);
    equal([p({}), p({ accessUntil: '2026-12-31' }), p({ accessUntil: '2026-11-29' }), p({ energy: 100, accessUntil: '2026-12-04' }), p({ accessUntil: '2026-12-04', preorder: true }),
      p({ accessUntil: '2026-12-04', noReplay: true }), p({ payType: 'pass', passStart: '2026-12-02', passLen: 3, accessUntil: '2026-12-04' })], Array(7).fill(null));
  }],
  ['本週學習：週一到週日、出席、跨午夜與未來日', () => {
    const on = (cs, now) => T.studyWeek(cs.map(c => C.normalizeCourse({ name: 'x', ...c })), new Date(now)).map(d => `${d.label}${d.on ? '*' : ''}${d.today ? '!' : ''}`).join('');
    const c = { studyDays: ['2026-11-29', '2026-11-30', '2026-12-02', '2026-12-04'] };
    equal(on([c], '2026-11-30T03:00:00Z'), '一*!二三四五六日');
    equal(on([c], '2026-12-06T03:00:00Z'), '一*二三*四五*六日!');
    equal(on([c], '2026-11-29T15:59:00Z'), '一二三四五六日*!');
    equal(on([c], '2026-11-29T16:00:00Z'), '一*!二三四五六日');
    equal(on([{ noReplay: true, lastStudiedAt: '2026-12-03T03:00:00Z', sessions: [{ at: '2026-12-01T19:00', attended: true }, { at: '2026-12-02T19:00', attended: false }] }], '2026-12-04T03:00:00Z'), '一二*三四五!六日');
    equal(on([{ lastStudiedAt: '2026-12-01T16:30:00Z' }], '2026-12-04T03:00:00Z'), '一二三*四五!六日');
  }],
  ['學習紀錄：重複不重覆記、舊的最後學習日不會消失、存檔保留', () => {
    const c = T.withStudy(T.withStudy(C.normalizeCourse({ name: 'x', lastStudiedAt: '2026-11-25T03:00:00Z' }), at(TODAY)), at(TODAY, 5));
    equal(C.normalizeCourse(JSON.parse(JSON.stringify(c))).studyDays, ['2026-11-25', TODAY]);
    equal(C.normalizeCourse({ name: 'x', studyDays: ['bad', null, '2026-01-01', '2026-01-01'] }).studyDays, ['2026-01-01']);
  }],
  ['補記出席：算在上課那天', () => {
    const c = C.normalizeCourse({ name: 'x', noReplay: true, sessions: [{ at: '2026-11-25T19:00' }] });
    const on = T.withAttendance(c, '2026-11-25T19:00', true);
    equal([...T.studyDates(on)], ['2026-11-25']); equal(on.lastStudiedAt, '2026-11-25T11:00:00.000Z');
    equal([...T.studyDates(T.withAttendance(on, '2026-11-25T19:00', false))], []);
  }],
  ['今日三件事：急的先、最多三件、下課就移除', () => {
    const cs = [{ id: 'far', name: 'far', sessions: [{ at: '2026-12-08T19:00' }] }, { id: 's', name: 's', sessions: [{ at: '2026-11-30T14:00', endTime: '16:00' }] },
      { id: 'e', name: 'e', accessUntil: '2026-12-05' }, { id: 'n', name: 'n', noReplay: true, sessions: [{ at: '2026-11-28T10:00' }] }, { id: 'p', name: 'p', preorder: true, launchDate: '2026-11-20', accessUntil: '2026-12-01' }].map(C.normalizeCourse);
    const subs = [sub({ start: '2026-11-01' }, { id: 'u', name: 'u' })];
    const ids = (c, sb, now) => { const r = T.todayItems(c, sb, R.DEFAULT_SETTINGS, new Date(now)); return [r.items.map(x => `${x.kind}:${(x.course || x.sub).id}`).join(), r.more]; };
    equal(ids(cs, subs, '2026-11-30T03:00:00Z'), ['session:s,attendance:n,launch:p', 2]);
    equal(ids(cs, subs, '2026-11-30T07:59:00Z')[0].includes('session:s'), true);
    equal(ids(cs, subs, '2026-11-30T08:00:00Z'), ['attendance:n,launch:p,charge:u', 1]);
    equal(ids([cs[0], cs[2]], [], '2026-11-30T03:00:00Z'), ['expiring:e,session:far', 0]);
    equal(ids([], [], '2026-11-30T03:00:00Z'), ['', 0]);
  }],
  ['一天只推播一次', () => {
    const now = 1e12, s = (date, status, min) => shouldSend({ date, status, at: now - min * 60000 }, TODAY, now);
    equal([shouldSend(undefined, TODAY, now), s('2026-11-29', 'done', 600), s(TODAY, 'done', 600), s(TODAY, 'sending', 5), s(TODAY, 'sending', 30)], [true, true, false, false, true]);
    equal([tooEarly('schedule', new Date('2026-11-29T17:00:00Z')), tooEarly('schedule', new Date('2026-11-29T23:00:00Z')), tooEarly('workflow_dispatch', new Date('2026-11-29T17:00:00Z')), tooEarly('schedule', new Date('2026-11-30T09:00:00Z'))], [true, false, false, false]);
  }],
  ['次數型服務：完成度與出席率分開，不會互相矛盾', () => {
    const s = (att, more = {}) => C.normalizeCourse({ name: 'x', kind: 'count', totalCount: 4, price: 4000, ...more,
      sessions: att.map((a, i) => ({ at: `2026-11-${String(10 + i).padStart(2, '0')}T19:00`, attended: a })) }, TODAY);
    const pick = c => { const p = R.courseProgress(c, TODAY); return [p.used, p.total, p.completion, p.rate, c.energy, R.courseStatus(c, TODAY)]; };
    equal(pick(s([true])), [1, 4, 25, 100, 25, 'inProgress']);
    equal(pick(s([true, false])), [1, 4, 25, 50, 25, 'inProgress']);
    equal(pick(s([true, false], { absentCounts: true })), [2, 4, 50, 50, 25, 'inProgress']);
    equal(pick(s([true, true, true, true])), [4, 4, 100, 100, 100, 'done']);
    equal(pick(s([null])), [0, 4, 0, null, 0, 'notStarted']);
    equal(pick(s([])), [0, 4, 0, null, 0, 'notStarted']);
    equal(pick(s([true, true, true, true, true, true])), [6, 6, 100, 100, 100, 'done']);
  }],
  ['舊的無回放課：自動轉成次數型，數字和以前一致', () => {
    const c = C.normalizeCourse({ name: 'x', noReplay: true, sessions: [{ at: '2026-11-01T19:00', attended: true }, { at: '2026-11-08T19:00', attended: false }, { at: '2026-12-20T19:00' }, { at: '2026-12-27T19:00' }] }, TODAY);
    const p = R.courseProgress(c, TODAY);
    equal([c.kind, c.totalCount, c.energy, p.used, p.rate, p.missed, R.isSelfPaced(c)], ['count', 4, 25, 2, 50, 25, false]);
    equal(C.normalizeCourse(JSON.parse(JSON.stringify(c)), TODAY).totalCount, 4);
  }],
  ['期間型服務：照時間走，結束算完成，不提醒到期', () => {
    const c = d => C.normalizeCourse({ name: 'x', kind: 'period', purchaseDate: '2026-11-21', accessUntil: '2026-12-10', energy: 90 }, d);
    equal([c('2026-11-20').energy, c(TODAY).energy, c('2026-12-10').energy, R.courseStatus(c('2026-12-11'), '2026-12-11')], [0, 50, 100, 'done']);
    equal(R.computeAlerts([c(TODAY)], R.DEFAULT_SETTINGS, at(TODAY)).expiring.length, 0);
    equal(C.normalizeCourse({ name: 'x', kind: 'period' }, TODAY).energy, 0);
  }],
  ['學習方式：CSV 來回不變、舊 CSV 不覆蓋', () => {
    const c = C.normalizeCourse({ name: 'S', purchaseDate: '2026-11-01', kind: 'count', totalCount: 10, absentCounts: true, sessions: [{ at: '2026-11-02T10:00', attended: true }] }, TODAY);
    const b = C.csvToCourses(C.coursesToCsv([c]))[0];
    for (const k of ['kind', 'totalCount', 'absentCounts']) equal(b[k], c[k], k);
    const m = C.mergeImport([c], C.csvToCourses('課程名稱,購買日期\nS,2026/11/01')).courses[0];
    for (const k of ['kind', 'totalCount', 'absentCounts', 'energy', 'sessions']) equal(m[k], c[k], k);
  }],
  ['實體課推播：含時段與地點', () => {
    const c = C.normalizeCourse({ name: 'x', location: '台北', sessions: [{ at: '2026-12-01T19:00', endTime: '21:00', mode: 'onsite' }] });
    equal(R.computePushMessages([c], { ...R.DEFAULT_SETTINGS, staleDigestWeekday: 0 }, at(TODAY)).map(m => m.body), ['《x》19:00–21:00\n📍 台北，記得預留交通時間']);
  }]
];
