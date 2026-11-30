// 一天只推播一次的規則（不碰資料庫，方便測試）
// state：{ date, status: 'sending' | 'done', at } 記在 users/{uid}/meta/push
const RETRY_MS = 30 * 60000;

// 這位使用者今天要不要發：沒發過才發；正在發的等 30 分鐘，逾時視為中斷、可以重試
export function shouldSend(state, today, now = Date.now()) {
  if (!state || state.date !== today) return true;
  if (state.status === 'done') return false;
  return now - Number(state.at || 0) >= RETRY_MS;
}

// GitHub 排程可能延遲到隔天凌晨：早上 7 點以前的排程不發，免得半夜吵人又佔掉當天的額度
export const tooEarly = (event, now = new Date()) =>
  event === 'schedule' && new Date(now.getTime() + 8 * 3600000).getUTCHours() < 7;
