/**
 * LINE Windows Agent - Browser Control Module
 *
 * Uses Playwright connectOverCDP to localhost:9333 (Chrome on Windows).
 * Chrome must already be running with --remote-debugging-port=9333
 */

import { chromium } from 'playwright';

const CDP_HOST = process.env.CDP_HOST || 'localhost';
const CDP_PORT = process.env.CDP_PORT || '9333';
const CDP_ENDPOINT = `http://${CDP_HOST}:${CDP_PORT}`;
const OA_MANAGER_URL = 'https://manager.line.biz/account';

// ─── Human-like delays ───
async function humanDelay(min = 500, max = 1500) {
  const delay = min + Math.random() * (max - min);
  await new Promise(r => setTimeout(r, delay));
}

// ─── Connect to Chrome via CDP ───
let cachedBrowser = null;

export async function getBrowser() {
  if (cachedBrowser && cachedBrowser.isConnected()) {
    return cachedBrowser;
  }

  console.log('[Browser] Connecting to Chrome CDP at', CDP_ENDPOINT);

  try {
    const browser = await chromium.connectOverCDP(CDP_ENDPOINT);
    cachedBrowser = browser;
    console.log('[Browser] ✓ Connected to Chrome');
    return browser;
  } catch (error) {
    console.error('[Browser] ✗ CDP connection failed:', error.message);
    throw error;
  }
}

// ─── Check if logged in to LINE OA ───
export async function checkLoginStatus(page) {
  const url = page.url();
  if (url.includes('login')) {
    return false;
  }
  // Also check for login redirect
  await humanDelay(1000, 2000);
  const html = await page.content();
  if (html.includes('login') && html.includes('password')) {
    return false;
  }
  return true;
}

// ─── Navigate to OA Manager and log in if needed ───
export async function ensureLoggedIn(page) {
  console.log('[Browser] Navigating to OA Manager...');
  await page.goto(OA_MANAGER_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await humanDelay(2000, 3000);

  const currentUrl = page.url();
  console.log('[Browser] Current URL:', currentUrl);

  if (currentUrl.includes('login')) {
    console.log('[Browser] Not logged in, attempting login...');

    // OA_EMAIL and OA_PASSWORD should be in .env
    const email = process.env.OA_EMAIL;
    const password = process.env.OA_PASSWORD;

    if (!email || !password) {
      throw new Error('OA_EMAIL and OA_PASSWORD not set in environment');
    }

    // Fill email
    const emailInput = await page.$('input[type="email"], input[name="email"], input[autocomplete="username"]');
    if (emailInput) {
      await emailInput.fill(email);
      await humanDelay(500, 1000);
    }

    // Click next / fill password
    const passwordInput = await page.$('input[type="password"], input[name="password"], input[autocomplete="current-password"]');
    if (passwordInput) {
      await passwordInput.fill(password);
      await humanDelay(500, 1000);

      // Press Enter or click login button
      await page.keyboard.press('Enter');
      await humanDelay(3000, 5000);
    }

    // Check if still on login page
    if (page.url().includes('login')) {
      throw new Error('Login failed - still on login page');
    }

    console.log('[Browser] ✓ Logged in successfully');
  }

  console.log('[Browser] ✓ Session active');
  return true;
}

// ─── Find and switch to user chat ───
export async function switchToUserChat(page, userName) {
  console.log('[Browser] Searching for user:', userName);

  await humanDelay(1000, 2000);

  // Try multiple search input selectors
  const searchSelectors = [
    'input[placeholder*="搜尋"]',
    'input[placeholder*="search"]',
    'input[placeholder*="Search"]',
    'input[type="search"]',
    '[data-testid="search-input"]',
    'input[aria-label*="搜尋"]',
    'input[aria-label*="search"]',
  ];

  let searchInput = null;
  for (const sel of searchSelectors) {
    const el = await page.$(sel);
    if (el) {
      searchInput = el;
      console.log('[Browser] Found search input with selector:', sel);
      break;
    }
  }

  if (!searchInput) {
    console.log('[Browser] Search input not found, trying direct navigation...');
    // Try to navigate directly to chat
    const chatUrls = [
      'https://manager.line.biz/account/chat',
      'https://manager.line.biz/chat',
      'https://manager.line.biz/account/chat/list',
    ];
    for (const url of chatUrls) {
      try {
        await page.goto(url, { waitUntil: 'networkidle', timeout: 10000 });
        await humanDelay(2000, 3000);
        searchInput = await page.$(searchSelectors[0]);
        if (searchInput) break;
      } catch (e) {
        // Try next URL
      }
    }
  }

  if (searchInput) {
    await searchInput.click();
    await humanDelay(300, 600);
    await searchInput.fill('');
    await searchInput.fill(userName);
    await humanDelay(800, 1500);

    // Press Enter to search
    await page.keyboard.press('Enter');
    await humanDelay(2000, 3000);

    // Click first result
    const resultSelectors = [
      'ul li button',
      'ul li a',
      '[role="listitem"] a',
      '[data-testid*="user"]',
      'div[data-testid="user-item"]',
      'li a',
    ];

    for (const sel of resultSelectors) {
      const result = await page.$(sel);
      if (result) {
        await result.click();
        await humanDelay(2000, 3000);
        console.log('[Browser] Clicked first search result');
        break;
      }
    }
  }

  // Take diagnostic screenshot
  await page.screenshot({ path: 'C:/tmp/line_search_result.png', fullPage: true }).catch(() => {});
  console.log('[Browser] Search attempt completed');
}

// ─── Type message with human-like behavior ───
export async function typeMessage(page, text) {
  console.log(`[Browser] Typing message (${text.length} chars)...`);

  const inputSelectors = [
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea',
    'div[role="textbox"]',
    'input[type="text"]',
  ];

  let inputEl = null;
  for (const sel of inputSelectors) {
    const el = await page.$(sel);
    if (el) {
      inputEl = el;
      console.log('[Browser] Found input with selector:', sel);
      break;
    }
  }

  if (!inputEl) {
    console.error('[Browser] Could not find input element!');
    await page.screenshot({ path: 'C:/tmp/line_no_input.png', fullPage: true }).catch(() => {});
    return false;
  }

  await inputEl.click();
  await humanDelay(300, 600);

  // Select all and delete
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await humanDelay(100, 200);
  await page.keyboard.press('Delete');

  // Type with variable speed
  const MIN = 30;
  const MAX = 120;
  const perCharDelay = MIN + Math.random() * (MAX - MIN);

  for (const char of text) {
    if (char === '\n') {
      await page.keyboard.down('Shift');
      await page.keyboard.press('Enter');
      await page.keyboard.up('Shift');
    } else {
      await page.keyboard.type(char, { delay: perCharDelay });
    }
    // Occasional pause
    if (Math.random() < 0.05) {
      await humanDelay(50, 200);
    }
  }

  console.log('[Browser] Finished typing');
  return true;
}

// ─── Click send button or use keyboard shortcut ───
export async function sendMessage(page) {
  console.log('[Browser] Looking for send button...');

  const sendSelectors = [
    'button:has-text("發送")',
    'button:has-text("傳送")',
    'button:has-text("Send")',
    'button[type="submit"]',
    '[data-testid="send-button"]',
    'button[class*="send"]',
    '[class*="send"] button',
  ];

  for (const sel of sendSelectors) {
    const btn = await page.$(sel);
    if (btn) {
      const isVisible = await btn.isVisible();
      if (isVisible) {
        await humanDelay(300, 700);
        await btn.click();
        console.log('[Browser] Sent via button:', sel);
        await humanDelay(500, 1000);
        return true;
      }
    }
  }

  // Fallback: Ctrl+Enter
  await page.keyboard.down('Control');
  await page.keyboard.press('Enter');
  await page.keyboard.up('Control');
  await humanDelay(500, 1000);
  console.log('[Browser] Sent via Ctrl+Enter');
  return true;
}

// ─── Main: send message to user via OA Manager ───
export async function sendOAMessage(userId, userName, messageText) {
  let browser = null;

  try {
    browser = await getBrowser();
    const context = browser.contexts().length > 0 ? browser.contexts()[0] : await browser.newContext();
    const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();

    // Ensure logged in
    await ensureLoggedIn(page);

    // Switch to user chat
    await switchToUserChat(page, userName);

    // Type message
    const typed = await typeMessage(page, messageText);
    if (!typed) {
      throw new Error('Could not type message');
    }

    // Send
    const sent = await sendMessage(page);
    if (!sent) {
      throw new Error('Could not send message');
    }

    // Screenshot for confirmation
    await page.screenshot({ path: 'C:/tmp/line_sent.png', fullPage: true }).catch(() => {});

    console.log(`[Browser] ✓ Message sent to ${userName}`);
    return { success: true };

  } catch (error) {
    console.error('[Browser] Error:', error.message);
    await page?.screenshot({ path: 'C:/tmp/line_error.png', fullPage: true }).catch(() => {});
    return { success: false, error: error.message };

  } finally {
    if (browser && !browser.isConnected()) {
      cachedBrowser = null;
    }
  }
}

// ─── Health check ───
export async function healthCheck() {
  try {
    const browser = await getBrowser();
    const context = browser.contexts().length > 0 ? browser.contexts()[0] : await browser.newContext();
    const page = await context.newPage();
    await page.goto(`http://localhost:${CDP_PORT}`, { timeout: 5000 }).catch(() => {});
    return { connected: true, browser: browser.version() };
  } catch (error) {
    return { connected: false, error: error.message };
  }
}
