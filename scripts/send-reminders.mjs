// 由 GitHub Actions 每天執行：讀取每位使用者的課程，計算今天該發的提醒，透過 Firebase Cloud Messaging 推播。
// 需要環境變數 FIREBASE_SERVICE_ACCOUNT（服務帳戶 JSON 全文）；APP_URL（選填，點通知要打開的網址）。
// TEST_PUSH=true 時不看規則，直接送一則測試通知給所有已註冊的裝置。
import admin from 'firebase-admin';
import { computePushMessages, DEFAULT_SETTINGS, taipeiToday } from '../js/reminders.js';
import { computeSubPushMessages, normalizeSub } from '../js/subs.js';
import { shouldSend, tooEarly } from './push-guard.mjs';

if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  console.error('缺少 FIREBASE_SERVICE_ACCOUNT，請在 GitHub 的 Settings > Secrets and variables > Actions 新增。');
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const appUrl = (process.env.APP_URL || '').trim().replace(/\/?$/, '/');
const testMode = process.env.TEST_PUSH === 'true';
const DEAD_TOKEN = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument'
]);

async function send(tokens, message) {
  const webpush = {
    notification: {
      title: message.title,
      body: message.body,
      tag: message.tag,
      ...(appUrl.startsWith('https://') ? { icon: appUrl + 'icons/icon-192.png' } : {})
    },
    ...(appUrl.startsWith('https://') ? { fcmOptions: { link: appUrl } } : {})
  };
  const res = await admin.messaging().sendEachForMulticast({ tokens, webpush });
  const dead = [];
  res.responses.forEach((r, i) => {
    if (!r.success) {
      console.warn('  傳送失敗', r.error?.code);
      if (DEAD_TOKEN.has(r.error?.code)) dead.push(tokens[i]);
    }
  });
  return { sent: res.successCount, dead };
}

// 先佔住今天的額度再發，兩個排程同時執行也不會重複
async function claim(ref, today) {
  return db.runTransaction(async tx => {
    if (!shouldSend((await tx.get(ref)).data(), today)) return false;
    tx.set(ref, { date: today, status: 'sending', at: Date.now() });
    return true;
  });
}

if (!testMode && tooEarly(process.env.GITHUB_EVENT_NAME)) {
  console.log('排程延遲到早上 7 點以前，這次不發，等早上再發。');
  process.exit(0);
}

let total = 0;
let failed = 0;
const today = taipeiToday();

const users = await db.collection('users').listDocuments();
console.log(`今天（台灣）${taipeiToday()}，共 ${users.length} 位使用者`);

async function remind(userRef) {
  const [userSnap, courseSnap, tokenSnap, subSnap] = await Promise.all([
    userRef.get(), userRef.collection('courses').get(), userRef.collection('tokens').get(), userRef.collection('subs').get()
  ]);
  let tokens = tokenSnap.docs.map(d => d.data().token).filter(Boolean);
  if (!tokens.length) return;
  const stateRef = userRef.collection('meta').doc('push');
  if (!testMode && !(await claim(stateRef, today))) {
    console.log(`使用者 ${userRef.id.slice(0, 6)}…：今天已經發過，略過`);
    return;
  }

  const settings = { ...DEFAULT_SETTINGS, ...(userSnap.data()?.settings || {}) };
  const messages = testMode
    ? [{ tag: 'test', title: '🧭 學習羅盤', body: '推播測試成功！之後每天早上會在這裡提醒你。' }]
    : [
        ...computePushMessages(courseSnap.docs.map(d => d.data()), settings),
        ...computeSubPushMessages(subSnap.docs.map(d => normalizeSub(d.data())), settings)
      ];
  console.log(`使用者 ${userRef.id.slice(0, 6)}…：${tokens.length} 台裝置、${messages.length} 則通知`);

  let sentHere = 0;
  for (const message of messages) {
    if (!tokens.length) break;
    const { sent, dead } = await send(tokens, message);
    total += sent;
    sentHere += sent;
    for (const t of dead) await userRef.collection('tokens').doc(t).delete();
    tokens = tokens.filter(t => !dead.includes(t));
    console.log(`  ・${message.title}（送達 ${sent}）`);
  }
  // 有通知卻一則都沒送出：不記成完成，讓備援排程再試
  if (messages.length && !sentHere) throw new Error('通知都沒有送達');
  if (!testMode) await stateRef.set({ date: today, status: 'done', at: Date.now() });
}

for (const userRef of users) {
  try { await remind(userRef); } catch (e) {
    failed++;
    console.error(`使用者 ${userRef.id.slice(0, 6)}… 推播失敗：${e.message}`);
  }
}

console.log(`完成，共送出 ${total} 則`);
if (failed) process.exitCode = 1;
