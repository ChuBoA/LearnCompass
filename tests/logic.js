// 規則測試：瀏覽器（tests/index.html）與 GitHub Actions（node --test）共用，不可使用瀏覽器 API。
import * as S from '../js/subs.js';
import * as C from '../js/csv.js';
import * as R from '../js/reminders.js';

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
  ['實體課推播：含時段與地點', () => {
    const c = C.normalizeCourse({ name: 'x', location: '台北', sessions: [{ at: '2026-12-01T19:00', endTime: '21:00', mode: 'onsite' }] });
    equal(R.computePushMessages([c], { ...R.DEFAULT_SETTINGS, staleDigestWeekday: 0 }, at(TODAY)).map(m => m.body), ['《x》19:00–21:00\n📍 台北，記得預留交通時間']);
  }]
];
