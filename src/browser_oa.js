/**
 * LINE Hybrid Bot - Browser OA Module (CDP Attach Mode)
 *
 * WSL2 直接透過 CDP 連線到 Windows Chrome：
 *   Chrome 必須已啟動 remote-debugging-port=9333
 *   WSL2 → Windows Chrome: ws://172.31.64.1:9333
 *
 * 已驗證流程（2026-05-15）：
 *   1. 手动在 Chrome 開啟 LINE OA Manager 聊天室分頁
 *   2. Playwright attach 到現有 page（不做任何 goto）
 *   3. 找到 textarea-ex#editor（Shadow DOM）
 *   4. textarea.fill() + textarea.press('Enter')
 *
 * 流程（worker 完整 flow）：
 *   attachToChatPage() → { browser, page }
 *   sendMessage(text, browser, page)
 *   由 caller 關閉 browser
 */

import { chromium } from 'playwright';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../.env') });

// WSL2 → Windows Chrome CDP
const CDP_HOST = process.env.WINDOWS_AGENT_HOST || '172.31.64.1';
const CDP_PORT = process.env.CDP_PORT || '9334';
const TMP_DIR = 'C:/tmp';

// ─── Helpers ───
function ensureTmpDir() {
  try {
    if (!fs.existsSync(TMP_DIR)) {
      fs.mkdirSync(TMP_DIR, { recursive: true });
    }
  } catch (_) {}
}

async function humanDelay(min = 500, max = 1500) {
  await new Promise(r => setTimeout(r, min + Math.random() * (max - min)));
}

async function safeScreenshot(page, label, filepath) {
  try {
    await page.screenshot({ path: filepath, fullPage: true });
    const stats = fs.statSync(filepath);
    console.log(`    ✓ ${label} → ${filepath} (${stats.size} bytes)`);
    return true;
  } catch (err) {
    console.error(`    ✗ ${label} failed: ${err.message}`);
    return false;
  }
}

// ─── CDP 工廠 ───
async function getCDPConnection() {
  const browser = await chromium.connectOverCDP(`http://${CDP_HOST}:${CDP_PORT}`);
  return browser;
}

// ─── 取得已存在的 chat.line.biz 分頁（不做任何 goto）───
export async function attachToChatPage() {
  console.log('\n[Browser] ★ attachToChatPage (no goto)');

  const browser = await getCDPConnection();
  const ctx = browser.contexts()[0] || await browser.newContext();
  const allPages = ctx.pages();

  console.log(`[Browser]   Total pages: ${allPages.length}`);
  for (let i = 0; i < allPages.length; i++) {
    const pg = allPages[i];
    console.log(`[Browser]   Page ${i}: ${pg.url().slice(0, 80)}`);
  }

  // 找包含 chat.line.biz 且不是 error 頁的分頁
  let chatPage = null;
  for (let i = 0; i < allPages.length; i++) {
    const url = allPages[i].url();
    if (url.includes('chat.line.biz') && !url.includes('/error')) {
      chatPage = allPages[i];
      console.log(`[Browser]   ✓ Using chat page at index ${i}`);
      break;
    }
  }

  // fallback：用第一個分頁
  if (!chatPage) {
    chatPage = allPages[0];
    console.log('[Browser]   ⚠ No chat page found, using page 0 as fallback');
  }

  await chatPage.bringToFront();
  await humanDelay(1500, 2500);

  await safeScreenshot(chatPage, 'Attached Page', `${TMP_DIR}/oa_attached.png`);
  console.log(`[Browser]   Page URL: ${chatPage.url()}`);
  console.log(`[Browser]   Page title: ${await chatPage.title()}`);

  return { browser, page: chatPage };
}

// ─── 發送訊息（已驗證：shadow DOM textarea-ex#editor）───
export async function sendMessage(text, browserArg, pageArg) {
  console.log(`\n[Browser] ★ sendMessage → "${text.slice(0, 40)}..."`);

  let browser, page;
  if (browserArg && pageArg) {
    browser = browserArg;
    page = pageArg;
    console.log('[Browser]   Reusing shared browser session');
  } else {
    throw new Error('sendMessage requires browserArg and pageArg');
  }

  await safeScreenshot(page, 'Before Send', `${TMP_DIR}/oa_02_before_send.png`);
  console.log(`[Browser]   Current URL: ${page.url()}`);
  console.log(`[Browser]   Current title: ${await page.title()}`);

  // ─── 找 textarea-ex#editor（Shadow DOM）───
  let textarea = null;
  let host = null;

  host = await page.$('textarea-ex#editor');
  if (host) {
    const shadowRootHandle = await host.evaluateHandle(el => el.shadowRoot);
    const shadowRoot = await shadowRootHandle.asElement();
    if (shadowRoot) {
      textarea = await shadowRoot.$('textarea');
      if (textarea) {
        const isVisible = await textarea.isVisible().catch(() => false);
        if (isVisible) {
          console.log('    ✓ Found textarea via shadow DOM (textarea-ex#editor)');
        } else {
          textarea = null;
        }
      }
    }
  }

  if (!textarea) {
    await safeScreenshot(page, 'Input Not Found', `${TMP_DIR}/oa_input_fail.png`);
    throw new Error('Message input not found (textarea-ex#editor)');
  }

  // ─── 填入訊息（使用 fill + Enter）───
  await textarea.click({ force: true });
  await humanDelay(300, 600);

  // 清除現有內容
  await textarea.fill('');
  await humanDelay(200, 400);

  // 填入新內容（使用 fill 而非 type）
  await textarea.fill(text);
  console.log(`    ✓ Filled ${text.length} chars via textarea.fill()`);
  await humanDelay(500, 1000);

  // 截圖確認
  await safeScreenshot(page, 'Before Submit', `${TMP_DIR}/oa_02b_before_submit.png`);

  const filledText = await textarea.evaluate(el => el.value).catch(() => '');
  console.log(`[Browser]   Textarea value: "${filledText.slice(0, 40)}"`);
  if (!filledText || filledText.trim() === '') {
    console.warn('[Browser]   ⚠ WARNING: textarea is EMPTY after fill!');
  }

  // ─── 發送：按 Enter ───
  await textarea.press('Enter');
  console.log('    ✓ Pressed Enter');
  await humanDelay(2000, 3000);

  await safeScreenshot(page, 'After Send', `${TMP_DIR}/oa_03_after_send.png`);

  // 確認 textarea 已清空（代表訊息已送出）
  const clearedText = await textarea.evaluate(el => el.value).catch(() => '(error)');
  console.log(`[Browser]   After submit, textarea: "${clearedText.slice(0, 40)}"`);
  if (!clearedText || clearedText.trim() === '') {
    console.log('[Browser]   ✓ Textarea cleared — message appears sent');
  } else {
    console.warn('[Browser]   ⚠ Textarea NOT cleared — message may NOT have been sent');
  }

  console.log('[Browser] ✓ Message sent');
}

// ─── 完整流程：attach → 發送 ───
export async function sendOAMessage(userId, text) {
  console.log(`\n[Browser] ★ sendOAMessage → userId=${userId} text="${text.slice(0, 40)}..."`);
  ensureTmpDir();

  try {
    const { browser, page } = await attachToChatPage();
    await sendMessage(text, browser, page);
    console.log('[Browser] ✓ Complete');
    await browser.close();
    return true;
  } catch (err) {
    console.error(`[Browser] ✗ sendOAMessage failed: ${err.message}`);
    return false;
  }
}

// ─── 測試 ───
export async function testSend() {
  console.log('\n╔═══════════════════════════════════════════════╗');
  console.log('║   Browser OA Test Send                        ║');
  console.log('╚═══════════════════════════════════════════════╝');
  ensureTmpDir();
  try {
    const { browser, page } = await attachToChatPage();
    await sendMessage('Hermes 測試成功');
    await browser.close();
    console.log('\n✓ testSend completed');
  } catch (err) {
    console.error(`\n✗ testSend failed: ${err.message}`);
    process.exit(1);
  }
}
