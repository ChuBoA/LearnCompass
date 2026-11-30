// 學習羅盤：每天早上 7:45 左右叫 GitHub 執行推播（貼到 Google Apps Script，步驟見 SETUP.md 第 10 步）
// 金鑰只放在 Apps Script 的「指令碼屬性」GITHUB_TOKEN，不要寫在這個檔案裡。
const REPO = 'chuboa/LearnCompass';

// 每天自動執行：失敗時 Google 會寄信通知
function triggerPush() {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('還沒設定 GITHUB_TOKEN（專案設定 → 指令碼屬性）');
  let last = '';
  for (let i = 0; i < 3; i++) {
    if (i) Utilities.sleep(20000);
    const res = UrlFetchApp.fetch(`https://api.github.com/repos/${REPO}/actions/workflows/reminders.yml/dispatches`, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      payload: JSON.stringify({ ref: 'main' }),
      muteHttpExceptions: true
    });
    const code = res.getResponseCode();
    if (code >= 200 && code < 300) { Logger.log('已通知 GitHub 執行推播'); return; }
    last = code === 401 ? '金鑰無效或過期，請重新建立' : code === 403 || code === 404 ? '金鑰權限不足，或不是這個專案的金鑰'
      : code === 422 ? '推播工作流程被停用，請到 GitHub 的 Actions 頁面啟用' : '';
    last = `GitHub 回應 ${code} ${last}`;
    if (code < 500 && code !== 429) break;
  }
  throw new Error(last);
}

// 只要執行一次：建立每天 7:45 左右（前後約 15 分鐘）的排程；重複執行不會多建
function setupDailyTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'triggerPush').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('triggerPush').timeBased().inTimezone('Asia/Taipei').everyDays(1).atHour(7).nearMinute(45).create();
  Logger.log('已建立每天早上 7:45 左右的排程');
}
