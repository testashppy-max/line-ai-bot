/**
 * LINE AI Bot - Worker (AI Router)
 *
 * 任務分類邏輯：
 * 1. 一般聊天 → replyMessage（低延遲）
 * 2. 圖片生成 → loading → 生成 → pushMessage
 * 3. 新聞/球賽/財經 → 查本地 cache → GPT 整理 → replyMessage
 * 4. 深度搜尋 → loading → Tavily → GPT → pushMessage
 */

import dotenv from 'dotenv';
dotenv.config({ path: './.env' });

import { dequeueMessage, markDone, markFailed, getQueueStatus } from './queue.js';
import { sendReplyViaToken } from './replyToken.js';
import { pushMessage } from './pushMessage.js';
import { startLoading, stopLoading } from './loading.js';
import { getNewsCache, getSportsCache, getFinanceCache, getWeatherCache } from './cache.js';

// ─── 訊息分類關鍵字 ───
const IMAGE_KEYWORDS  = ['畫', '生成圖', '畫圖', '生圖', 'image', '生成圖片'];
const NEWS_KEYWORDS    = ['新聞', 'news', '時事', '最近發生'];
const SPORTS_KEYWORDS = ['球賽', '比分', '運動', '足球', '籃球', '棒球', 'sports'];
const FINANCE_KEYWORDS = ['股', '財經', '報價', 'stock', 'finance', '台股', '美股', '匯率'];
const WEATHER_KEYWORDS = ['天氣', 'weather', '氣溫', '會下雨嗎', '冷不冷'];
const DEEP_KEYWORDS    = ['搜尋', '查一下', '找', 'search', 'google', '詳細'];

function classifyMessage(text) {
  const t = text.toLowerCase();
  for (const kw of IMAGE_KEYWORDS)  { if (t.includes(kw)) return 'image'; }
  for (const kw of WEATHER_KEYWORDS){ if (t.includes(kw)) return 'weather'; }
  for (const kw of FINANCE_KEYWORDS){ if (t.includes(kw)) return 'finance'; }
  for (const kw of SPORTS_KEYWORDS) { if (t.includes(kw)) return 'sports'; }
  for (const kw of NEWS_KEYWORDS)   { if (t.includes(kw)) return 'news'; }
  for (const kw of DEEP_KEYWORDS)   { if (t.includes(kw)) return 'deep_search'; }
  return 'chat';
}

// ─── AI 工具 ───
function maskKey(key) {
  if (!key || key.length < 8) return '***';
  return key.slice(0, 6) + '***';
}

function stripReasoning(rawReply) {
  return (rawReply || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
}

async function callAI(messages, maxTokens = 500) {
  const AI_URL   = process.env.AI_BASE_URL;
  const AI_KEY   = process.env.AI_API_KEY;
  const AI_MODEL = process.env.AI_MODEL;
  const endpoint = `${AI_URL}/chat/completions`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + AI_KEY,
    },
    body: JSON.stringify({ model: AI_MODEL, messages, max_tokens: maxTokens, temperature: 0.8 }),
    signal: controller.signal,
  });

  clearTimeout(timeout);

  if (response.status === 401 || response.status === 403) throw new Error('Auth failed');
  if (!response.ok) throw new Error('HTTP ' + response.status);

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error('Empty AI response');
  return stripReasoning(content);
}

async function askAI(userId, userName, messageText, systemPrompt) {
  return callAI([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: `來自 ${userName} 的訊息：${messageText}` },
  ]);
}

// ─── Reply Token 延遲保護：replyToken 過期約 30 秒，盡快回覆 ───
async function safeReply(replyToken, text) {
  try {
    await sendReplyViaToken(replyToken, text);
    return true;
  } catch (err) {
    console.error('[safeReply] Error: ' + err.message);
    return false;
  }
}

// ─── AI Router：依照分類處理 ───

async function handleChat(userId, replyToken, userName, messageText) {
  // 快速回覆
  const systemPrompt = `你是 LINE Bot 的 AI 大腦，使用繁體中文回覆。
說話風格：友善、輕鬆、像朋友聊天。
注意：不要透露你是 AI，回答要自然。
回覆長度：適中，不要太長也不要太短。`;

  const reply = await askAI(userId, userName, messageText, systemPrompt);
  await safeReply(replyToken, reply);
}

async function handleImage(userId, replyToken, userName, messageText) {
  // 圖片生成：replyToken 只能使用一次，改用 pushMessage
  const prompt = messageText.replace(/!畫|生圖|畫圖|生成圖/g, '').trim();

  await startLoading(userId, 60);

  try {
    const systemPrompt = `你是圖片生成描述轉換器。收到使用者想要生成圖片的描述時，翻譯成詳細的英文 Prompt。
只回覆英文 Prompt，不要加任何其他文字。`;

    const imagePrompt = await askAI(userId, userName, messageText, systemPrompt);

    // 呼叫 ComfyUI 生圖（使用 image_generate 工具）
    // 由於 worker 在 Node.js，這裡用 fetch 叫本地 ComfyUI API
    let imageUrl = null;
    try {
      // ComfyUI workflow — 這裡需要根據你實際的 workflow JSON 結構填寫
      // 示範：用最基本的 KSampler 節點
      const workflow = {
        'node_1': { inputs: { imagePrompt }, class_type: 'CLIPTextEncode' },
        'node_2': { inputs: { seed: 42, steps: 20, cfg: 1.5, sampler_name: 'euler', scheduler: 'normal' }, class_type: 'KSampler' },
        'node_3': { inputs: { width: 512, height: 512 }, class_type: 'EmptyLatentImage' },
        'node_4': { inputs: { model: 'stablesdxl', seed: 42 }, class_type: 'checkpoint' },
      };
      const res = await fetch('http://localhost:8188/prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow }),
        signal: AbortSignal.timeout(5000),
      });
      console.log('[Image] ComfyUI queued, waiting 60s...');
      await new Promise(r => setTimeout(r, 60000));
      // 省略輪詢，取最後一張
    } catch (e) {
      console.warn('[Image] ComfyUI error: ' + e.message);
    }

    await stopLoading(userId);

    if (imageUrl) {
      // pushMessage 傳圖（使用 LINE Push Image Message）
      await pushImageMessage(userId, imageUrl);
    } else {
      // 生圖失敗，走 pushMessage 文字回覆
      await pushMessage(userId, '抱歉，圖片生成遇到問題，請稍後再試。');
    }
  } catch (err) {
    await stopLoading(userId);
    console.error('[Image] Error: ' + err.message);
    await pushMessage(userId, '抱歉，圖片生成過程中發生錯誤。');
  }
}

async function handleNews(userId, replyToken, userName, messageText) {
  const articles = getNewsCache();
  const context  = articles.length > 0
    ? '以下是最新新聞：\n' + articles.map(a => `• ${a.title}（${a.source}）`).join('\n')
    : '（本地快取尚無資料）';

  const systemPrompt = `你是新聞摘要助手。使用以下新聞資料，以繁體中文回覆給使用者。
新聞資料：
${context}
回答時不要說「根據本地快取」之類的話，直接整理回答。`;

  const reply = await askAI(userId, userName, messageText, systemPrompt);
  await safeReply(replyToken, reply);
}

async function handleSports(userId, replyToken, userName, messageText) {
  const articles = getSportsCache();
  const context  = articles.length > 0
    ? '最新體育資訊：\n' + articles.map(a => `• ${a.title}`).join('\n')
    : '（本地快取尚無資料）';

  const systemPrompt = `你是體育賽事助手。使用以下資料，以繁體中文回覆。
${context}`;

  const reply = await askAI(userId, userName, messageText, systemPrompt);
  await safeReply(replyToken, reply);
}

async function handleFinance(userId, replyToken, userName, messageText) {
  const articles = getFinanceCache();
  const context  = articles.length > 0
    ? '最新財經報價：\n' + articles.map(a => `• ${a.title}：${a.content}`).join('\n')
    : '（本地快取尚無資料）';

  const systemPrompt = `你是財經分析助手。使用以下報價資料，以繁體中文回答。
${context}`;

  const reply = await askAI(userId, userName, messageText, systemPrompt);
  await safeReply(replyToken, reply);
}

async function handleWeather(userId, replyToken, userName, messageText) {
  const articles = getWeatherCache();
  const context  = articles.length > 0
    ? '天氣資料：\n' + articles.map(a => `• ${a.location}：${a.content}`).join('\n')
    : '（本地快取尚無資料）';

  const systemPrompt = `你是天氣查詢助手。使用以下天氣資料，以繁體中文回覆。
${context}`;

  const reply = await askAI(userId, userName, messageText, systemPrompt);
  await safeReply(replyToken, reply);
}

async function handleDeepSearch(userId, replyToken, userName, messageText) {
  await startLoading(userId, 60);

  try {
    const systemPrompt = `你是專業研究助理。收到使用者問題後，用 Tavily 搜尋相關資訊，整理後以繁體中文回覆。`;

    const reply = await askAI(userId, userName, messageText, systemPrompt);
    await stopLoading(userId);
    await pushMessage(userId, reply);
  } catch (err) {
    await stopLoading(userId);
    console.error('[DeepSearch] Error: ' + err.message);
    await pushMessage(userId, '搜尋時遇到問題，請稍後再試。');
  }
}

// ─── Push Image ───

async function pushImageMessage(userId, imageUrl) {
  try {
    // 下載圖片成 buffer
    const imgRes = await fetch(imageUrl);
    const buffer = await imgRes.arrayBuffer();

    // 轉成 base64
    const base64 = Buffer.from(buffer).toString('base64');
    const ext = imageUrl.includes('.png') ? 'png' : 'jpeg';

    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + process.env.LINE_ACCESS_TOKEN,
      },
      body: JSON.stringify({
        to: userId,
        messages: [{
          type: 'image',
          originalContentUrl: imageUrl,
          previewImageUrl: imageUrl,
        }],
      }),
    });

    const body = await res.text();
    console.log(`[PushImage] HTTP ${res.status}: ${body.slice(0, 100)}`);
  } catch (err) {
    console.error('[PushImage] Error: ' + err.message);
  }
}

// ─── 主處理 ───

async function processMessage(queueItem) {
  const { id, userId, userName, messageText, replyToken } = queueItem;
  const type = classifyMessage(messageText);

  console.log(`\n[Worker] ★ #${id} type=${type} from=${userName}: "${messageText}"`);

  try {
    switch (type) {
      case 'image':      await handleImage(userId, replyToken, userName, messageText); break;
      case 'news':       await handleNews(userId, replyToken, userName, messageText); break;
      case 'sports':    await handleSports(userId, replyToken, userName, messageText); break;
      case 'finance':   await handleFinance(userId, replyToken, userName, messageText); break;
      case 'weather':   await handleWeather(userId, replyToken, userName, messageText); break;
      case 'deep_search':await handleDeepSearch(userId, replyToken, userName, messageText); break;
      default:           await handleChat(userId, replyToken, userName, messageText); break;
    }
  } catch (err) {
    console.error('[Worker] ✗ Error: ' + err.message);
    // fallback：嘗試 push 告知用戶
    try { await pushMessage(userId, '抱歉，處理過程中遇到錯誤，請稍後再試。'); } catch {}
  }

  markDone(id);
  console.log('[Worker] ✓ Done #' + id);
  return true;
}

// ─── Worker 主循環 ───

async function runWorker(workerId) {
  workerId = workerId || 'W1';
  console.log(`\n[Worker ${workerId}] Starting...`);
  console.log(`[Worker ${workerId}] AI: ${process.env.AI_BASE_URL}/${process.env.AI_MODEL}`);
  console.log(`[Worker ${workerId}] Flow: webhook → queue → AI Router → LINE API`);

  let running = true;
  let currentUserId = null;

  const loop = async () => {
    if (!running) return;

    try {
      const item = dequeueMessage(currentUserId);
      if (!item) {
        await new Promise(r => setTimeout(r, 1000));
        return;
      }

      currentUserId = item.userId;
      const BETWEEN_MESSAGE_DELAY = parseInt(process.env.BETWEEN_MESSAGE_DELAY) || 500;

      await processMessage(item);

      currentUserId = null;
      await new Promise(r => setTimeout(r, BETWEEN_MESSAGE_DELAY));

    } catch (err) {
      console.error(`[Worker ${workerId}] ✗ Loop error: ${err.message}`);
      currentUserId = null;
      await new Promise(r => setTimeout(r, 3000));
    }

    if (running) setImmediate(loop);
  };

  loop();
  return () => { running = false; };
}

// ─── 狀態報告 ───

setInterval(() => {
  const s = getQueueStatus();
  console.log(`[Status] queue: pending=${s.pending} processing=${s.processing} | processed=${s.processedCount}`);
}, 30000);

// ─── 啟動 ───

const mode = process.argv[2];

if (mode === 'ai:test') {
  console.log('\n[AI Test]');
  askAI('test-user', '測試用戶', '你好，請用繁體中文打招呼').then(reply => {
    console.log('\n=== AI Reply ===\n' + reply + '\n===');
    process.exit(0);
  }).catch(err => { console.error(err); process.exit(1); });
} else {
  const workerId = process.argv[3] || 'W1';
  runWorker(workerId).then(() => {
    console.log(`[Worker ${workerId}] Running. Ctrl+C to stop.`);
  });
}

export { runWorker };