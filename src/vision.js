/**
 * LINE Hybrid Bot - Vision Analysis Module
 *
 * 功能：
 *   analyzeScreenshot(imagePath) — 截圖視覺分析
 *
 * 支援 Provider：
 *   1. OpenAI GPT-4o Vision（需要 VISION_OPENAI_KEY）
 *   2. Ollama 本地模型（Qwen2.5-VL 等，需要 Ollama 運行）
 *
 * 回傳結構：
 *   {
 *     description: string,       // 畫面描述
 *     chatStatus: string,        // 'open' | 'closed' | 'searching' | 'unknown'
 *     elements: [{               // 可互動元素
 *       type: string,            // 'button' | 'input' | 'link' | 'icon'
 *       text: string,            // 可見文字
 *       selector: string,       // 建議 selector
 *       purpose: string,        // 功能描述
 *       visible: boolean,
 *     }],
 *     selectors: {              // 各功能建議 selector
 *       searchInput: string,
 *       searchButton: string,
 *       sendButton: string,
 *       messageInput: string,
 *       firstChatLink: string,
 *     },
 *     raw: string,              // 原始回覆（除錯用）
 *   }
 */

import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../.env') });

// ─── 預設 Provider 參數 ────────────────────────────────────────────
const VISION_PROVIDER  = process.env.VISION_PROVIDER  || 'openai';   // 'openai' | 'ollama'
const VISION_API_KEY  = process.env.VISION_OPENAI_KEY || process.env.OPENAI_API_KEY || '';
const VISION_BASE_URL = process.env.VISION_BASE_URL   || 'https://api.openai.com/v1';
const VISION_MODEL    = process.env.VISION_MODEL      || 'gpt-4o';
const OLLAMA_MODEL    = process.env.OLLAMA_MODEL       || 'qwen2.5-vl';

// ─── Prompt Template ───────────────────────────────────────────────
const SYSTEM_PROMPT = `你是一個專業的網頁 UI 分析師，專門分析 LINE OA Manager 截圖。

回覆格式（嚴格 JSON，無其他文字）：
{
  "description": "畫面整體描述（20-50字）",
  "chatStatus": "open | closed | searching | no_result | unknown",
  "elements": [
    {
      "type": "button | input | link | icon",
      "text": "可見文字或aria-label",
      "selector": "實際可用的 CSS selector",
      "purpose": "功能說明",
      "visible": true
    }
  ],
  "selectors": {
    "searchInput": "搜尋框的 selector（包含 placeholder*=\"搜\" 或 type=\"search\" 等）",
    "sendButton": "發送訊息按鈕的 selector",
    "messageInput": "訊息輸入框的 selector（contenteditable 或 textarea）",
    "firstChatLink": "第一個聊天室連結的 selector"
  }
}

注意：
- selector 必須是可實際在 Playwright 中使用的 CSS selector
- 如果元素看不見或不存在，selector 留空 ""
- chatStatus 只能是：open（聊天室已開）、closed（未在聊天室）、searching（搜尋中）、no_result（搜尋無結果）、unknown
`.trim();

const USER_PROMPT = (imageB64, extraContext) => `
分析這張截圖。

${extraContext ? '額外上下文：' + extraContext : ''}

截圖路徑：${imageB64 ? '(base64 encoded)' : 'N/A'}
`.trim();

// ─── 讀圖片 → base64 ───────────────────────────────────────────────
function imageToBase64(imagePath) {
  // 支援 Windows 路徑（C:/...）和 WSL 路徑（/mnt/c/...）
  const normalizedPath = imagePath.replace(/^\/mnt\/c\//, 'C:/').replace(/\//g, path.sep);
  const absolutePath = path.isAbsolute(normalizedPath)
    ? normalizedPath
    : path.resolve(process.cwd(), normalizedPath);

  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Screenshot not found: ${absolutePath}`);
  }

  const buffer = fs.readFileSync(absolutePath);
  const ext = path.extname(absolutePath).toLowerCase();
  const mimeType = ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/webp';
  return buffer.toString('base64');
}

// ─── 解析 Vision LLM 回覆 ──────────────────────────────────────────
function parseVisionResponse(rawText) {
  try {
    // 嘗試 JSON block
    const jsonMatch = rawText.match(/```json\n?([\s\S]*?)\n?```/) ||
                      rawText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      // 驗證必要欄位
      if (parsed.description !== undefined && parsed.selectors !== undefined) {
        return parsed;
      }
    }
  } catch (e) {
    // fall through to raw parse
  }

  // fallback: 回傳 raw text + 基本結構
  return {
    description: rawText.slice(0, 100),
    chatStatus: 'unknown',
    elements: [],
    selectors: {
      searchInput: '',
      sendButton: '',
      messageInput: '',
      firstChatLink: '',
    },
    raw: rawText,
    parseError: true,
  };
}

// ─── OpenAI GPT-4o Vision ───────────────────────────────────────────
async function analyzeWithOpenAI(imagePath, extraContext) {
  const imageB64 = imageToBase64(imagePath);

  const endpoint = `${VISION_BASE_URL}/chat/completions`;
  console.log(`[Vision:OpenAI] endpoint=${endpoint} model=${VISION_MODEL}`);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + VISION_API_KEY,
    },
    body: JSON.stringify({
      model: VISION_MODEL,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: {
                url: `data:image/png;base64,${imageB64}`,
                detail: 'high',
              },
            },
            {
              type: 'text',
              text: USER_PROMPT(null, extraContext),
            },
          ],
        },
      ],
      max_tokens: 800,
      temperature: 0.1,
    }),
    signal: controller.signal,
  });

  clearTimeout(timeout);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI Vision HTTP ${response.status}: ${body.slice(0, 200)}`);
  }

  const data = await response.json();
  const rawText = data.choices?.[0]?.message?.content ?? '';
  console.log(`[Vision:OpenAI] raw response (${rawText.length} chars): ${rawText.slice(0, 120)}`);

  return parseVisionResponse(rawText);
}

// ─── Ollama Qwen2.5-VL ─────────────────────────────────────────────
async function analyzeWithOllama(imagePath, extraContext) {
  const imageB64 = imageToBase64(imagePath);

  const OLLAMA_BASE = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
  const endpoint = `${OLLAMA_BASE}/api/generate`;
  console.log(`[Vision:Ollama] endpoint=${endpoint} model=${OLLAMA_MODEL}`);

  const prompt = `${SYSTEM_PROMPT}

---
User question: ${USER_PROMPT(null, extraContext)}

截圖（base64 PNG，請直接分析）:
${imageB64}
`.trim();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      prompt,
      stream: false,
      options: {
        temperature: 0.1,
        num_predict: 800,
      },
    }),
    signal: controller.signal,
  });

  clearTimeout(timeout);

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Ollama HTTP ${response.status}: ${body.slice(0, 200)}`);
  }

  const data = await response.json();
  const rawText = data.response ?? '';
  console.log(`[Vision:Ollama] raw response (${rawText.length} chars): ${rawText.slice(0, 120)}`);

  return parseVisionResponse(rawText);
}

// ─── 主要 API ───────────────────────────────────────────────────────

/**
 * 分析截圖
 *
 * @param {string} imagePath — 截圖檔案路徑（絕對或相對）
 * @param {object} options
 *   - provider: 'openai' | 'ollama' | 'auto'（auto 先嘗試 openai，失敗用 ollama）
 *   - extraContext: string — 額外給 LLM 的上下文（例如「正在搜尋 'user123'」）
 * @returns {Promise<object>} 分析結果
 */
export async function analyzeScreenshot(imagePath, options = {}) {
  const { provider: forceProvider, extraContext = '' } = options;

  console.log(`\n[Vision] ★ analyzeScreenshot("${imagePath}")`);
  console.log(`[Vision]   file exists: ${fs.existsSync(imagePath.replace(/^\/mnt\/c\//, 'C:/').replace(/\//g, path.sep))}`);

  // 決定 provider
  let provider = forceProvider || VISION_PROVIDER;

  if (provider === 'auto') {
    // auto: 先試 OpenAI，沒有 key 就用 Ollama
    provider = VISION_API_KEY ? 'openai' : 'ollama';
  }

  // 如果指定了不存在的 provider，降級
  if (provider === 'openai' && !VISION_API_KEY) {
    console.warn('[Vision] No VISION_OPENAI_KEY, falling back to Ollama');
    provider = 'ollama';
  }

  if (provider === 'ollama') {
    // 測試 Ollama 是否活著
    try {
      const OLLAMA_BASE = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
      const ping = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (!ping.ok) throw new Error('Ollama not responding');
    } catch (e) {
      console.error('[Vision] Ollama not available:', e.message);
      return {
        description: 'Vision 分析不可用（Ollama 未運行）',
        chatStatus: 'unknown',
        elements: [],
        selectors: { searchInput: '', sendButton: '', messageInput: '', firstChatLink: '' },
        error: 'Ollama not available: ' + e.message,
        raw: '',
      };
    }
  }

  try {
    const result = provider === 'openai'
      ? await analyzeWithOpenAI(imagePath, extraContext)
      : await analyzeWithOllama(imagePath, extraContext);

    console.log(`[Vision]   description: ${result.description}`);
    console.log(`[Vision]   chatStatus:  ${result.chatStatus}`);
    console.log(`[Vision]   elements:    ${result.elements?.length ?? 0} found`);
    console.log(`[Vision]   selectors:`);
    console.log(`[Vision]     searchInput:   ${result.selectors?.searchInput || '(none)'}`);
    console.log(`[Vision]     sendButton:    ${result.selectors?.sendButton || '(none)'}`);
    console.log(`[Vision]     messageInput:  ${result.selectors?.messageInput || '(none)'}`);
    console.log(`[Vision]     firstChatLink: ${result.selectors?.firstChatLink || '(none)'}`);

    return {
      ...result,
      provider,
      analyzedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.error('[Vision] Analysis failed:', err.message);

    // auto fallback: OpenAI 失敗且有 Ollama
    if (provider === 'openai' && !forceProvider) {
      console.warn('[Vision] OpenAI failed, trying Ollama...');
      try {
        return await analyzeWithOllama(imagePath, extraContext);
      } catch (e2) {
        // give up
      }
    }

    return {
      description: 'Vision 分析失敗',
      chatStatus: 'unknown',
      elements: [],
      selectors: { searchInput: '', sendButton: '', messageInput: '', firstChatLink: '' },
      error: err.message,
      raw: '',
      provider,
      analyzedAt: new Date().toISOString(),
    };
  }
}

// ─── 測試入口 ───────────────────────────────────────────────────────
if (process.argv[1] && process.argv[1].endsWith('vision.js')) {
  const imagePath = process.argv[2] || 'C:/tmp/oa_00_before.png';
  const extraContext = process.argv[3] || '';

  console.log('╔═══════════════════════════════════════════════╗');
  console.log('║   Vision Analysis Test                         ║');
  console.log('╚═══════════════════════════════════════════════╝');

  analyzeScreenshot(imagePath, { extraContext }).then(result => {
    console.log('\n=== Final Result ===');
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  }).catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
}
