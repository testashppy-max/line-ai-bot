/**
 * LINE Reply Token Sender
 * 使用 replyToken 發送 LINE 官方訊息（保證送達，跨裝置）
 *
 * replyToken 只能使用一次，且有時間限制（約30秒）
 * 因此 Worker 處理速度必須夠快
 */

const LINE_REPLY_URL = 'https://api.line.me/v2/bot/message/reply';

export async function sendReplyViaToken(replyToken, text) {
  console.log(`[ReplyToken] Sending via reply token (${replyToken.slice(0, 20)}...)`);

  try {
    const res = await fetch(LINE_REPLY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.LINE_ACCESS_TOKEN,
      },
      body: JSON.stringify({
        replyToken,
        messages: [{ type: 'text', text }],
      }),
    });

    const body = await res.text();
    console.log(`[ReplyToken] HTTP ${res.status}: ${body.slice(0, 200)}`);

    if (res.ok) {
      console.log('[ReplyToken] ✓ Reply sent successfully');
      return true;
    } else {
      console.error('[ReplyToken] ✗ Reply failed: HTTP ' + res.status);
      return false;
    }
  } catch (err) {
    console.error('[ReplyToken] ✗ Exception: ' + err.message);
    return false;
  }
}