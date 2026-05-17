/**
 * LINE Push Message Sender
 * 使用 LINE Messaging API Push 端點直接發送訊息給用戶
 * 不需要 replyToken，只需要 userId
 *
 * API: POST https://api.line.me/v2/bot/message/push
 */

const LINE_PUSH_URL = 'https://api.line.me/v2/bot/message/push';

export async function pushMessage(userId, text) {
  console.log(`[PushAPI] Pushing to ${userId}: "${text.slice(0, 50)}..."`);

  try {
    const res = await fetch(LINE_PUSH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.LINE_ACCESS_TOKEN,
      },
      body: JSON.stringify({
        to: userId,
        messages: [{ type: 'text', text }],
      }),
    });

    const body = await res.text();
    console.log(`[PushAPI] HTTP ${res.status}: ${body.slice(0, 200)}`);

    if (res.ok) {
      console.log('[PushAPI] ✓ Push success');
      return true;
    } else {
      console.error('[PushAPI] ✗ Push failed: HTTP ' + res.status);
      return false;
    }
  } catch (err) {
    console.error('[PushAPI] ✗ Exception: ' + err.message);
    return false;
  }
}
