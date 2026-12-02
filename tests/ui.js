// 畫面測試：把 APP 載入隔離的 iframe（不連 Firebase、不碰真正的 localStorage 與 Service Worker），只在本機執行。
import { equal } from './logic.js';

const wait = (ms = 60) => new Promise(r => setTimeout(r, ms));
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

export async function openApp(width, data) {
  const frame = document.createElement('iframe');
  frame.style.cssText = `width:${width}px;height:800px;border:0;position:absolute;left:-9999px;top:0`;
  document.body.append(frame);
  const mem = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]));
  const inject = `<script>
    (() => { const m = ${JSON.stringify(mem).replace(/</g, '\\u003c')};
      const s = { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; }, clear() {} };
      Object.defineProperty(window, 'localStorage', { value: s }); window.__mem = m;
      delete Navigator.prototype.serviceWorker; window.confirm = () => true; window.fetch = () => Promise.reject(new Error('測試不連網'));
      window.__errors = []; addEventListener('error', e => __errors.push(e.message)); addEventListener('unhandledrejection', e => __errors.push(String(e.reason)));
    })();
  </script>`;
  // 手機的捲軸浮在內容上、不佔寬度
  const phone = width < 720 ? '<style>::-webkit-scrollbar{width:0;height:0}</style>' : '';
  const html = (await (await fetch('../index.html', { cache: 'no-store' })).text())
    .replace(/<head>/, `<head><base href="${new URL('../', location.href)}">${inject}${phone}`)
    .replace('<script src="config.js"></script>', '<script>self.LC_CONFIG = { firebase: null };</script>')
    .replace('js/app.js"', `js/app.js?t=${Date.now()}"`);
  if (!html.includes('firebase: null') || !html.includes('__mem')) throw new Error('隔離失敗，停止測試');
  frame.contentDocument.open(); frame.contentDocument.write(html); frame.contentDocument.close();
  const w = frame.contentWindow;
  const $ = s => w.document.querySelector(s);
  if ('serviceWorker' in w.navigator || w.localStorage === localStorage) throw new Error('隔離失敗，停止測試');
  for (let i = 0; i < 100 && !$('.card'); i++) await wait(50);
  if (!$('.card')) throw new Error('APP 沒有載入完成 ' + (w.__errors || []).join(';'));
  return { w, $, $$: s => [...w.document.querySelectorAll(s)], get: k => JSON.parse(w.__mem[k]), close: () => frame.remove(),
    async click(s) { if (!$(s)) throw new Error('找不到 ' + s); $(s).click(); await wait(); },
    async set(el, v) { el.value = v; for (const t of ['input', 'change']) el.dispatchEvent(new w.Event(t, { bubbles: true })); await wait(20); } };
}

const period = p => ({ price: 100, currency: 'TWD', feePct: 0, ...p });
const makeSub = (periods, more = {}) => ({ id: 's1', name: '名稱非常非常長的學習平台年度訂閱會員方案', cycle: 'month', every: 1, periods: periods.map(period), ...more });
const mixed = () => makeSub([
  { start: day(-200), end: day(-150), endType: 'cancel', price: 10, currency: 'USD', feePct: 1.5 },
  { start: day(-100), end: day(-60), endType: 'pause', price: 200, currency: 'TWD', feePct: 0 },
  { start: day(-40), price: 1000, currency: 'JPY', feePct: 2 }]);
const base = { purchaseDate: day(-60), category: '學習', price: 900 };
const courses = [
  { ...base, id: 'a', name: '很長的課程名稱'.repeat(5), energy: 45, teacher: '老師', platform: '平台', accessUntil: day(60), pinned: true },
  { ...base, id: 'b', name: '募資', preorder: true, launchDate: day(20) },
  { ...base, id: 'c', name: '無回放', noReplay: true, location: '台北市', sessions: [{ at: day(-3) + 'T19:00', mode: 'onsite', attended: true }, { at: day(3) + 'T19:00', endTime: '21:00', mode: 'onsite' }] },
  { ...base, id: 'd', name: '期限', payType: 'pass', passStart: day(-1), passLen: 5, passUnit: 'day', accessUntil: day(3) },
  { ...base, id: 'e', name: '訂閱', payType: 'sub', subId: 's1' }];
const brief = s => s.periods.map(p => [p.price, p.currency, p.feePct]);

async function withApp(width, data, fn) {
  const app = await openApp(width, { 'lc.courses': courses, 'lc.settings': { ratesAuto: false }, ...data });
  try { await fn(app); equal(app.w.__errors, [], '程式錯誤'); } finally { app.close(); }
}
async function editSub(app) { await app.click('.tabs [data-tab="subs"]'); await app.click('[data-action="sub-filter"][data-value="all"]'); await app.click('[data-action="edit-sub"][data-id="s1"]'); }
async function saveSub(app) { app.$('#sub-form').requestSubmit(); await wait(150); if (app.$('#sub-editor').open) throw new Error('訂閱沒有存成功'); return app.get('lc.subs')[0]; }

export const uiTests = [
  ['各段幣別不同：打開再儲存，幣別與手續費不變', () => withApp(1000, { 'lc.subs': [mixed()] }, async app => {
    await editSub(app); equal(brief(await saveSub(app)), [[10, 'USD', 1.5], [200, 'TWD', 0], [1000, 'JPY', 2]]);
  })],
  ['各段幣別不同：改上方幣別只影響目前這段', () => withApp(1000, { 'lc.subs': [mixed()] }, async app => {
    await editSub(app); await app.set(app.$('#sub-form').currency, 'EUR');
    equal(brief(await saveSub(app)).map(p => p[1]), ['USD', 'TWD', 'EUR']);
  })],
  ['各段幣別不同：刪除最後一段，前面幣別不變', () => withApp(1000, { 'lc.subs': [mixed()] }, async app => {
    await editSub(app); await app.click('[data-premove="2"]');
    equal(app.$('#sub-form').currency.value, 'TWD'); equal(brief(await saveSub(app)), [[10, 'USD', 1.5], [200, 'TWD', 0]]);
  })],
  ['各段幣別不同：重新訂閱後再改幣別，舊的各段不變', () => withApp(1000, { 'lc.subs': [makeSub([{ start: day(-200), end: day(-150), endType: 'cancel', price: 10, currency: 'USD', feePct: 1.5 }, { start: day(-100), end: day(-60), endType: 'cancel', price: 200 }])] }, async app => {
    await editSub(app); await app.click('[data-pact="resume"]'); await app.set(app.$('#sub-form').currency, 'JPY');
    equal(brief(await saveSub(app)).map(p => p[1]), ['USD', 'TWD', 'JPY']);
  })],
  ['期間金額前的符號是該段的幣別', () => withApp(1000, { 'lc.subs': [mixed()] }, async app => {
    await editSub(app); equal(app.$$('#sub-periods .period-row').map(r => r.querySelector('.money-mini em').textContent), ['US$', 'NT$', '¥']);
  })],
  ['同日扣款與加購：表單兩筆分開存，再開再存不變', () => withApp(1000, { 'lc.subs': [makeSub([{ start: day(-10), ext: [{ type: 'buy', date: day(-10), until: day(60), amount: 300 }] }], { charges: [{ date: day(-10), twd: 105 }] })] }, async app => {
    await editSub(app); equal(app.$$('#sub-charges input').map(i => i.value).sort(), ['', '105']);
    await app.set(app.$$('#sub-charges input').find(i => !i.value), '310');
    const want = [['', 105], ['buy', 310]]; const read = s => s.charges.map(c => [c.key, c.twd]);
    equal(read(await saveSub(app)), want); await editSub(app); equal(read(await saveSub(app)), want);
    await editSub(app); await app.set(app.$$('#sub-charges input').find(i => i.value === '310'), '');
    equal(read(await saveSub(app)), [['', 105]]);
  })],
  ['只有加購那天的舊紀錄：可以清掉，不會留下舊值', () => withApp(1000, { 'lc.subs': [makeSub([{ start: day(-10), ext: [{ type: 'buy', date: day(-5), until: day(60), amount: 300 }] }], { charges: [{ date: day(-5), twd: 305 }] })] }, async app => {
    await editSub(app); await app.set(app.$$('#sub-charges input').find(i => i.value === '305'), '');
    equal((await saveSub(app)).charges, []);
  })],
  ['訂閱頁一鍵記錄：同日另一筆不會被蓋掉', () => withApp(1000, { 'lc.subs': [makeSub([{ start: day(-10), feePct: 1.5, ext: [{ type: 'buy', date: day(-10), until: day(60), amount: 300 }] }])] }, async app => {
    await app.click('.tabs [data-tab="subs"]');
    for (const v of [105, 310]) { const row = app.$('[data-charge]'); row.querySelector('input').value = v; row.querySelector('button').click(); await wait(150); }
    equal(app.get('lc.subs')[0].charges.map(c => c.twd).sort(), [105, 310]);
  })],
  ['卡片：沒填的老師平台不顯示、沒有連結時是不能點的「無連結」', () => withApp(1000, { 'lc.courses': [...courses, { ...base, id: 'z', name: '有連結', link: 'https://example.com/' }] }, async app => {
    equal(app.$$('.card').filter(c => c.querySelector('.meta')).map(c => c.dataset.id), ['a']);
    const main = app.$('.card[data-id="a"] .card-actions').firstElementChild;
    equal([main.tagName, main.textContent, !!main.closest('[data-action]')], ['SPAN', '無連結', false]);
    await app.click('.card[data-id="a"] .card-actions > .disabled'); equal(app.$('#editor').open, false);
    equal(app.$('.card[data-id="z"] .card-actions').firstElementChild.href, 'https://example.com/');
  })],
  ['卡片：同一排的金額、能量、按鈕對齊', () => withApp(1280, { 'lc.subs': [makeSub([{ start: day(-40) }])] }, async app => {
    const rows = {};
    for (const c of app.$$('.card')) (rows[Math.round(c.getBoundingClientRect().top)] ||= []).push(c);
    for (const row of Object.values(rows)) for (const s of ['.price-row', '.energy', '.card-actions']) {
      const tops = row.map(c => c.querySelector(s).getBoundingClientRect().top);
      if (Math.max(...tops) - Math.min(...tops) > 2) throw new Error(`${s} 高低差 ${Math.max(...tops) - Math.min(...tops)}px（${row.map(c => c.dataset.id)}）`);
    }
  })],
  ['卡片：「⋯」一次只開一個、不超出畫面、刪除要確認', () => withApp(360, {}, async app => {
    app.$('.card[data-id="a"] .card-menu summary').click(); await wait(); app.$('.card[data-id="b"] .card-menu summary').click(); await wait();
    equal(app.$$('.card-menu[open]').map(m => m.closest('.card').dataset.id), ['b']);
    const r = app.$('.card-menu[open] .card-menu-list').getBoundingClientRect(); equal(r.left >= 0 && r.right <= 360, true, '選單位置');
    let asked = 0; app.w.confirm = () => { asked++; return false; };
    await app.click('.card-menu[open] [data-action="delete"]'); equal([asked, app.get('lc.courses').length], [1, courses.length]);
    app.w.confirm = () => true; await app.click('.card[data-id="b"] [data-action="delete"]'); await wait(150);
    equal(app.get('lc.courses').some(c => c.id === 'b'), false);
  })],
  ['資料夾：只露出最新兩篇，打開後全部都在', () => withApp(360, { 'lc.notes': [1, 2, 3].map(i => ({ id: 'n' + i, courseId: 'a', title: '很長的筆記標題'.repeat(8) + i, html: '<p>x</p>', tags: [], createdAt: day(-i) + 'T00:00:00Z', updatedAt: day(-i) + 'T00:00:00Z' })) }, async app => {
    await app.click('.tabs [data-tab="notes"]');
    equal(app.$$('.folder-paper > span').map(s => s.textContent.at(-1)), ['1', '2']);
    equal(app.w.document.documentElement.scrollWidth, 360); equal(app.$('.folder-card').scrollWidth <= app.$('.folder-card').clientWidth, true, '資料夾寬度');
    await app.click('[data-action="open-folder"]'); equal(app.$$('.note-card').length, 3);
  })],
  ['首頁羅盤：調高能量點亮今天、調低不記、三件事不超過三列', () => withApp(1000, {}, async app => {
    equal(app.$$('.week-dots .on').length <= 1, true); equal(app.$$('.today-list li').length <= 3, true);
    const slide = async v => { const el = app.$('.card[data-id="a"] .energy input'); el.value = v; el.dispatchEvent(new app.w.Event('change', { bubbles: true })); await wait(150); };
    const days = () => app.get('lc.courses').find(c => c.id === 'a').studyDays;
    await slide(40); equal(days(), []);
    await slide(50); await slide(60); equal(days().length, 1);
    equal([!!app.$('.week-dots .now.on'), !!app.$('.compass path.now.on')], [true, true]);
  })],
  ['首頁羅盤：每一列都能按', () => withApp(1000, { 'lc.subs': [makeSub([{ start: day(-28) }])] }, async app => {
    const n = app.$$('.today-main').length;
    for (let i = 0; i < n; i++) {
      await app.click('.tabs [data-tab="courses"]'); app.$$('.today-main')[i].click(); await wait();
      if (!app.$('#editor').open && !app.$('#sub-editor').open && app.$('#view-alerts').hidden) throw new Error(`第 ${i + 1} 列沒有反應`);
      app.$('#editor').close(); app.$('#sub-editor').close();
    }
  })],
  ['次數型服務：卡片顯示完成度與出席率，編輯時數字和卡片一致', () => withApp(1000, { 'lc.courses': [...courses, { ...base, id: 's', name: '一對一教練', kind: 'count', totalCount: 10, sessions: [-9, -2].map((d, i) => ({ at: day(d) + 'T10:00', attended: i === 0 })) }] }, async app => {
    const card = () => app.$('.card[data-id="s"] .energy'); const read = () => [card().querySelector('output').textContent, card().querySelector('.energy-note').textContent];
    equal(read(), ['1／10 次', '出席率 50%・出席 1 次，缺席 1 次']);
    await app.click('[data-action="edit"][data-id="s"]');
    equal([app.$('.kind-count').hidden, app.$('#energy-hint').textContent.startsWith('完成度 1／10 次・出席率 50%')], [false, true]);
    app.$('#editor-form').absentCounts.checked = true; app.$('#editor-form').absentCounts.dispatchEvent(new app.w.Event('change', { bubbles: true })); await wait();
    equal(app.$('#energy-hint').textContent.startsWith('完成度 2／10 次'), true);
    app.$('#editor-form').requestSubmit(); await wait(150);
    equal(read(), ['2／10 次', '出席率 50%・出席 1 次，缺席 1 次（已扣次數）']);
    await app.click('.card[data-id="s"] .card-menu summary'); await app.click('.tabs [data-tab="stats"]');
    equal(app.$('#view-stats').textContent.includes('錯過的課'), true);
  })],
  ['課程：打開再儲存，資料不變', () => withApp(1000, { 'lc.subs': [makeSub([{ start: day(-40) }])] }, async app => {
    for (const c of courses) {
      const once = async () => { await app.click(`[data-action="edit"][data-id="${c.id}"]`); app.$('#editor-form').requestSubmit(); await wait(150); const { updatedAt, ...o } = app.get('lc.courses').find(x => x.id === c.id); return o; };
      equal(await once(), await once(), c.name);
    }
  })],
  ...[320, 360, 412, 721, 768, 861, 1280].map(width => [`版面 ${width}px：各分頁與編輯視窗沒有超出`, () => withApp(width, { 'lc.subs': [mixed()] }, async app => {
    const over = [];
    const check = (what, el) => { const n = el.scrollWidth - el.clientWidth; if (n > 1) over.push(`${what} ${n}px`); };
    for (const t of ['courses', 'notes', 'subs', 'alerts', 'stats', 'settings']) {
      await app.click(`.tabs [data-tab="${t}"]`); check(t, app.w.document.documentElement);
      for (const el of app.$$('.card, .sub-row, .alert-item, .panel')) if (el.getClientRects().length) check(`${t} .${el.className}`, el);
    }
    await app.click('.tabs [data-tab="courses"]');
    for (const c of courses) {
      await app.click(`[data-action="edit"][data-id="${c.id}"]`);
      for (const p of ['once', 'pass', 'sub']) { await app.set(app.$('#editor-form').payType, p); check(`${c.name}/${p}`, app.$('#editor .dlg-body')); }
      app.$('#editor').close();
    }
    await editSub(app); await app.click('[data-pact="buy"]'); await app.click('[data-pact="gift"]'); check('訂閱編輯', app.$('#sub-editor .dlg-body'));
    equal(over, [], '超出');
  })])
];
