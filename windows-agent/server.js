/**
 * LINE Windows Agent - HTTP Server
 *
 * Receives commands from WSL2 via HTTP and controls Chrome via Playwright.
 * Runs on Windows, connects to Chrome via localhost:9333.
 *
 * Endpoints:
 *   POST /send     { userId, userName, messageText } → send message via OA Manager
 *   GET  /health   → health check
 *   GET  /status   → browser + login status
 */

import express from 'express';
import { sendOAMessage, healthCheck } from './browser.js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const app = express();
app.use(express.json());

// ─── Logging middleware ───
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ─── POST /send ───
app.post('/send', async (req, res) => {
  const { userId, userName, messageText } = req.body;

  if (!userId || !userName || !messageText) {
    return res.status(400).json({
      success: false,
      error: 'Missing required fields: userId, userName, messageText',
    });
  }

  console.log(`[/send] userId=${userId} userName=${userName} text="${messageText.substring(0, 50)}..."`);

  try {
    const result = await sendOAMessage(userId, userName, messageText);

    if (result.success) {
      console.log(`[/send] ✓ Success`);
      res.json({ success: true });
    } else {
      console.log(`[/send] ✗ Failed: ${result.error}`);
      res.json({ success: false, error: result.error });
    }
  } catch (error) {
    console.error(`[/send] Exception:`, error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── GET /health ───
app.get('/health', async (req, res) => {
  const health = await healthCheck();
  res.json({
    status: 'ok',
    time: new Date().toISOString(),
    browser: health,
  });
});

// ─── GET /status ───
app.get('/status', async (req, res) => {
  const health = await healthCheck();
  res.json({
    agent: 'line-windows-agent',
    version: '1.0.0',
    uptime: process.uptime(),
    browser: health,
  });
});

// ─── Start ───
const PORT = process.env.AGENT_PORT || 7788;
const HOST = process.env.AGENT_HOST || '0.0.0.0';

app.listen(PORT, HOST, () => {
  console.log('');
  console.log('╔═══════════════════════════════════════════════╗');
  console.log('║   LINE Windows Agent                          ║');
  console.log('║   HTTP API for WSL2 Playwright Bridge         ║');
  console.log('╠═══════════════════════════════════════════════╣');
  console.log(`║   Listening: http://${HOST}:${PORT}             ║`);
  console.log('║   Endpoints:                                  ║');
  console.log('║     POST /send   → send LINE message          ║');
  console.log('║     GET  /health → health check               ║');
  console.log('║     GET  /status → agent status               ║');
  console.log('╚═══════════════════════════════════════════════╝');
  console.log('');
  console.log('Waiting for commands from WSL2...');
});
