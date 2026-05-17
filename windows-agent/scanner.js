/**
 * LINE OA Manager - DOM Scanner v3 (No-Goto Mode)
 *
 * 不會導航，只掃描目前已開啟的分頁。
 * 請先手動進入 LINE OA Manager 聊天室頁，再執行此腳本。
 *
 * 執行方式（Windows Node.js）：
 *   cd C:\windows-agent
 *   node scanner.js
 */

import { chromium } from 'playwright';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

const CDP_HOST = 'localhost';
const CDP_PORT = '9333';
const TMP_DIR = 'C:/tmp';

// ─── 確保截圖目錄存在 ───
function ensureTmpDir() {
  try {
    if (!fs.existsSync(TMP_DIR)) {
      fs.mkdirSync(TMP_DIR, { recursive: true });
      console.log(`[Init] Created: ${TMP_DIR}`);
    }
    fs.accessSync(TMP_DIR, fs.constants.W_OK);
    console.log(`[Init] ✓ ${TMP_DIR} writable\n`);
  } catch (err) {
    console.error(`[Init] ✗ ${TMP_DIR} error: ${err.message}`);
  }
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

async function scanDOM() {
  console.log('╔═══════════════════════════════════════════════╗');
  console.log('║   LINE OA Manager DOM Scanner v3             ║');
  console.log('║   (No-Goto Mode - scans current page only)    ║');
  console.log('╚═══════════════════════════════════════════════╝\n');

  ensureTmpDir();

  // ─── 1. 連線 CDP ───
  console.log('[Step 1] Connecting to Chrome CDP...');
  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://${CDP_HOST}:${CDP_PORT}`);
    console.log(`    ✓ Connected to Chrome ${browser.version()}\n`);
  } catch (err) {
    console.error(`    ✗ CDP connection failed: ${err.message}`);
    process.exit(1);
  }

  // ─── 2. 取得所有分頁 ───
  console.log('[Step 2] Finding existing pages...');
  const context = browser.contexts().length > 0 ? browser.contexts()[0] : await browser.newContext();
  const allPages = context.pages();
  console.log(`    Total pages: ${allPages.length}`);

  for (let i = 0; i < allPages.length; i++) {
    const p = allPages[i];
    const url = p.url();
    console.log(`    Page ${i}: ${url}`);
  }

  // ─── 3. 分頁選擇：只允許 chat.line.biz ───
  const chatPages = allPages.filter(p => p.url().includes('chat.line.biz'));

  if (chatPages.length === 0) {
    console.error('    ✗ No chat.line.biz page found.');
    console.error('    Available pages:');
    for (let i = 0; i < allPages.length; i++) {
      console.error(`      [${i}] ${allPages[i].url()}`);
    }
    console.error('\n    Please open a chat.line.biz page first, then run scanner again.');
    await browser.close();
    throw new Error('No chat.line.biz page available');
  }

  // 使用第一個找到的 chat.line.biz 分頁
  page = chatPages[0];
  const selectedUrl = page.url();
  const selectedTitle = await page.title();

  console.log('    ✓ Selected page:');
  console.log(`      URL: ${selectedUrl}`);
  console.log(`      Title: ${selectedTitle}`);
  console.log();

  // ─── 4. 目前 URL ───
  const currentUrl = page.url();
  console.log('[Step 3] Current page URL:');
  console.log(`    ${currentUrl}`);
  console.log(`    Login: ${currentUrl.includes('login') ? '✗ On login page' : '✓ Not on login page'}\n`);

  // ─── 5. 等待頁面穩定 ───
  console.log('[Step 4] Waiting for page to settle...');
  try {
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  } catch (e) {}
  await humanDelay(2000, 3000);

  // ─── 6. 截圖（掃描前）───
  await safeScreenshot(page, 'Before Scan', `${TMP_DIR}/scan_00_before.png`);

  // ─── 7. 找聊天室連結 ───
  console.log('[Step 5] Scanning for chat links...');
  const chatLinkSelectors = [
    'a[href*="chat"]',
    'a:has-text("聊天")',
    'a:has-text("Chat")',
    '[data-testid*="chat"]',
    'nav a',
    'aside a',
    'menu a',
    '[role="navigation"] a',
  ];

  let foundChatLink = false;
  for (const sel of chatLinkSelectors) {
    const els = await page.$$(sel);
    if (els.length > 0) {
      console.log(`    ✓ "${sel}" → ${els.length} element(s)`);
      for (const el of els.slice(0, 3)) {
        const text = (await el.innerText().catch(() => '(no text)')).trim().slice(0, 40);
        const href = await el.getAttribute('href').catch(() => '(no href)');
        console.log(`        text="${text}" href="${href}"`);
        if (text.includes('聊天') || text.includes('Chat') || href?.includes('chat')) {
          foundChatLink = true;
        }
      }
    }
  }
  console.log(`    Chat link found: ${foundChatLink ? '✓ Yes' : '✗ No'}\n`);

  // ─── 8. 搜尋框 ───
  console.log('[Step 6] Scanning for search inputs...');
  const searchSelectors = [
    'input[placeholder*="搜"]',
    'input[placeholder*="search"]',
    'input[placeholder*="Search"]',
    'input[placeholder*="Search..."]',
    'input[aria-label*="搜"]',
    'input[aria-label*="search"]',
    'input[aria-label*="Search"]',
    'input[type="search"]',
    '[data-testid*="search"] input',
    'input[class*="search"]',
    'input[class*="Search"]',
  ];

  let foundSearch = false;
  for (const sel of searchSelectors) {
    const el = await page.$(sel);
    if (el) {
      const placeholder = await el.getAttribute('placeholder').catch(() => '');
      const ariaLabel = await el.getAttribute('aria-label').catch(() => '');
      const type = await el.getAttribute('type').catch(() => '');
      const isVisible = await el.isVisible().catch(() => false);
      const rect = await el.boundingBox().catch(() => null);
      console.log(`    ✓ "${sel}"`);
      console.log(`        placeholder="${placeholder}"`);
      console.log(`        aria-label="${ariaLabel}"`);
      console.log(`        type="${type}" visible=${isVisible} box=${rect ? `${rect.width}x${rect.height}` : 'N/A'}`);
      if (isVisible) foundSearch = true;
    }
  }
  console.log(`    Search input: ${foundSearch ? '✓ Found' : '✗ Not visible'}\n`);

  // ─── 9. 訊息輸入框 ───
  console.log('[Step 7] Scanning for message inputs...');
  const inputSelectors = [
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea',
    'div[role="textbox"]',
    'input[type="text"]',
  ];

  let foundInput = false;
  for (const sel of inputSelectors) {
    const els = await page.$$(sel);
    if (els.length > 0) {
      console.log(`    ✓ "${sel}" → ${els.length} element(s)`);
      for (const el of els.slice(0, 5)) {
        const tag = await el.evaluate(e => e.tagName);
        const contentEditable = await el.getAttribute('contenteditable').catch(() => null);
        const role = await el.getAttribute('role').catch(() => null);
        const placeholder = await el.getAttribute('placeholder').catch(() => '');
        const isVisible = await el.isVisible().catch(() => false);
        const rect = await el.boundingBox().catch(() => null);
        console.log(`        <${tag}> ce=${contentEditable} role=${role} placeholder="${placeholder}" visible=${isVisible} box=${rect ? `${Math.round(rect.width)}x${Math.round(rect.height)}` : 'N/A'}`);
        if (isVisible && (contentEditable === 'true' || role === 'textbox')) {
          foundInput = true;
        }
      }
    }
  }
  console.log(`    Message input: ${foundInput ? '✓ Found' : '✗ Not visible'}\n`);

  // ─── 10. 發送按鈕 ───
  console.log('[Step 8] Scanning for send buttons...');
  const sendSelectors = [
    'button:has-text("發送")',
    'button:has-text("傳送")',
    'button:has-text("Send")',
    'button:has-text("send")',
    'button[type="submit"]',
    '[class*="send"] button',
    '[class*="Send"]',
    '[class*="SendButton"]',
    '[class*="sendButton"]',
    '[data-testid*="send"]',
    'button svg[class*="send"]',
    '[class*="icon-send"]',
    '[class*="iconSend"]',
  ];

  let foundSend = false;
  for (const sel of sendSelectors) {
    const els = await page.$$(sel);
    if (els.length > 0) {
      console.log(`    ✓ "${sel}" → ${els.length} element(s)`);
      for (const el of els.slice(0, 5)) {
        const text = (await el.innerText().catch(() => '(no text)')).trim().slice(0, 30);
        const disabled = await el.getAttribute('disabled').catch(() => null);
        const isVisible = await el.isVisible().catch(() => false);
        const classes = (await el.getAttribute('class').catch(() => '') || '').slice(0, 60);
        const rect = await el.boundingBox().catch(() => null);
        console.log(`        "${text}" disabled=${disabled !== null} visible=${isVisible} class="${classes}" box=${rect ? `${Math.round(rect.width)}x${Math.round(rect.height)}` : 'N/A'}`);
        if (isVisible && disabled === null) foundSend = true;
      }
    }
  }
  console.log(`    Send button: ${foundSend ? '✓ Found' : '✗ Not visible'}\n`);

  // ─── 11. 所有按鈕 ───
  console.log('[Step 9] All buttons (visible, first 30)...');
  const buttons = await page.$$('button');
  console.log(`    Total buttons: ${buttons.length}`);
  let shown = 0;
  for (const btn of buttons) {
    const isVisible = await btn.isVisible().catch(() => false);
    if (!isVisible) continue;
    if (shown >= 30) break;
    shown++;
    const text = (await btn.innerText().catch(() => '')).trim().replace(/\n/g, ' ').slice(0, 40);
    const disabled = await btn.getAttribute('disabled').catch(() => null);
    const classes = (await btn.getAttribute('class').catch(() => '') || '').slice(0, 60);
    const rect = await btn.boundingBox().catch(() => null);
    console.log(`    [${shown}] "${text}" disabled=${disabled !== null} class="${classes}" box=${rect ? `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}` : 'N/A'}`);
  }
  console.log();

  // ─── 12. 所有 input ───
  console.log('[Step 10] All inputs (visible)...');
  const inputs = await page.$$('input');
  console.log(`    Total inputs: ${inputs.length}`);
  let shownInputs = 0;
  for (const input of inputs) {
    const isVisible = await input.isVisible().catch(() => false);
    if (!isVisible) continue;
    if (shownInputs >= 20) break;
    shownInputs++;
    const type = await input.getAttribute('type').catch(() => '');
    const placeholder = await input.getAttribute('placeholder').catch(() => '');
    const ariaLabel = await input.getAttribute('aria-label').catch(() => '');
    const rect = await input.boundingBox().catch(() => null);
    console.log(`    [${shownInputs}] type="${type}" placeholder="${placeholder}" aria-label="${ariaLabel}" box=${rect ? `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}x${Math.round(rect.height)}` : 'N/A'}`);
  }
  console.log();

  // ─── 13. DOM 結構 ───
  console.log('[Step 11] DOM structure (depth ≤ 3, visible only)...');
  const structure = await page.evaluate(() => {
    const result = [];
    const walk = (el, depth) => {
      if (depth > 3) return;
      const tag = el.tagName?.toLowerCase();
      if (!tag) return;
      const id = el.id ? `#${el.id}` : '';
      const cls = el.className && typeof el.className === 'string'
        ? `.${el.className.split(' ').filter(Boolean).join('.')}`
        : '';
      const text = (el.innerText || '').slice(0, 20).replace(/\n/g, ' ').trim();
      const placeholder = el.getAttribute?.('placeholder') || '';
      const ce = el.getAttribute?.('contenteditable');
      const role = el.getAttribute?.('role');
      const isVisible = el.offsetParent !== null;
      if (tag && (id || cls || text || placeholder || ce || role)) {
        result.push(`${'  '.repeat(depth)}<${tag}${id}${cls}> "${text}" ph="${placeholder}" ce=${ce} role=${role} vis=${isVisible}`);
      }
      for (const child of el.children || []) {
        walk(child, depth + 1);
      }
    };
    walk(document.body, 0);
    return result.slice(0, 100).join('\n');
  });
  console.log(structure || '    (no structure found)');
  console.log();

  // ─── 14. Shadow DOM ───
  console.log('[Step 12] Checking Shadow DOM...');
  const shadowInfo = await page.evaluate(() => {
    const shadows = [];
    const findShadows = (el, path) => {
      if (el.shadowRoot) {
        shadows.push({ path, tag: el.tagName.toLowerCase(), id: el.id || '' });
      }
      for (const child of el.children || []) {
        findShadows(child, path + ' > ' + child.tagName.toLowerCase());
      }
    };
    findShadows(document.body, 'body');
    return shadows;
  });
  if (shadowInfo.length > 0) {
    console.log(`    ✓ Found ${shadowInfo.length} Shadow DOM:`);
    for (const s of shadowInfo) {
      console.log(`       ${s.path} [${s.tag}${s.id ? '#' + s.id : ''}]`);
    }
  } else {
    console.log('    No Shadow DOM found');
  }
  console.log();

  // ─── 15. href 連結列表 ───
  console.log('[Step 13] All links with href...');
  const links = await page.$$('a[href]');
  let linkCount = 0;
  for (const link of links) {
    const isVisible = await link.isVisible().catch(() => false);
    if (!isVisible) continue;
    const href = await link.getAttribute('href').catch(() => '');
    const text = (await link.innerText().catch(() => '')).trim().slice(0, 40);
    if (href) {
      console.log(`    "${text}" → ${href}`);
      linkCount++;
      if (linkCount >= 30) break;
    }
  }
  console.log();

  // ─── 截圖（掃描後）───
  await safeScreenshot(page, 'After Scan', `${TMP_DIR}/scan_01_after.png`);

  console.log('╔═══════════════════════════════════════════════╗');
  console.log('║   Scan Complete                               ║');
  console.log('╚═══════════════════════════════════════════════╝');
  console.log('\nScreenshots:');
  console.log(`  1. ${TMP_DIR}/scan_00_before.png`);
  console.log(`  2. ${TMP_DIR}/scan_01_after.png`);
  console.log('\nShare the terminal output above.');
  console.log('Next step: Based on selectors found, we will build switchToUserChat + sendMessage.\n');

  // ─── 正確的關閉方式 ───
  await browser.close();
  console.log('[Done] Browser closed.');
}

scanDOM().catch(async err => {
  console.error('\n╔═══════════════════════════════════════════════╗');
  console.error('║   Scanner ERROR                               ║');
  console.error('╚═══════════════════════════════════════════════╝');
  console.error(err.message);
  console.error(err.stack);
  try {
    // 嘗試關閉瀏覽器
  } catch (e) {}
  process.exit(1);
});
