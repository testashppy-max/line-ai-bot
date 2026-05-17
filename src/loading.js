/**
 * LINE Loading Animation API
 * POST https://api.line.me/v2/bot/chat/loading/start
 */

const LINE_LOADING_URL = 'https://api.line.me/v2/bot/chat/loading/start';

export async function startLoading(userId, loadingSeconds = 30) {
  // LINE 官方建議 max 60 秒，最少 1 秒
  const secs = Math.max(1, Math.min(60, loadingSeconds));

  try {
    const res = await fetch(LINE_LOADING_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.LINE_ACCESS_TOKEN,
      },
      body: JSON.stringify({
        chatId: userId,
        loadingSeconds: secs,
      }),
    });

    const body = await res.text();
    if (res.ok) {
      console.log(`[Loading] Started for ${userId} (${secs}s)`);
      return true;
    } else {
      console.warn(`[Loading] HTTP ${res.status}: ${body.slice(0, 100)}`);
      return false;
    }
  } catch (err) {
    console.warn('[Loading] Exception: ' + err.message);
    return false;
  }
}

export async function stopLoading(userId) {
  const LINE_STOP_URL = 'https://api.line.me/v2/bot/chat/loading/stop';

  try {
    const res = await fetch(LINE_STOP_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.LINE_ACCESS_TOKEN,
      },
      body: JSON.stringify({ chatId: userId }),
    });

    if (res.ok) {
      console.log(`[Loading] Stopped for ${userId}`);
      return true;
    } else {
      console.warn(`[Loading] Stop HTTP ${res.status}`);
      return false;
    }
  } catch (err) {
    console.warn('[Loading] Stop exception: ' + err.message);
    return false;
  }
}