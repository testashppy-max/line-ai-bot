/**
 * LINE Hybrid Bot - Webhook Server (Pure LINE Messaging API)
 * 職責：接收 LINE Webhook 事件 → 寫入佇列 → Worker 處理
 */

import express from 'express';
import crypto from 'crypto';
import { enqueueMessage, getQueueStatus } from './queue.js';
import { getOrCreateUser, getUser, setNoteName, getAllUsers } from './users.js';
import { getCacheStatus } from './cache.js';
import dotenv from 'dotenv';

dotenv.config({ path: './.env' });

const app = express();
app.use(express.json({ verify: (req, _res, buf) => {
  req.rawBody = buf;
}}));

function verifySignature(rawBody, signature, channelSecret) {
  const hmac = crypto.createHmac('SHA256', channelSecret);
  hmac.update(rawBody);
  const digest = hmac.digest('base64');
  return signature === digest;
}

async function getDisplayName(userId) {
  try {
    const res = await fetch('https://api.line.me/v2/bot/profile/' + userId, {
      headers: { 'Authorization': 'Bearer ' + process.env.LINE_ACCESS_TOKEN },
    });
    if (res.ok) {
      const profile = await res.json();
      return profile.displayName;
    }
  } catch (err) {
    console.warn('[Webhook] getDisplayName error: ' + err.message);
  }
  return userId;
}

app.post(process.env.LINE_WEBHOOK_PATH || '/webhook', async (req, res) => {
  const signature = req.headers['x-line-signature'];
  const rawBody  = req.rawBody;

  if (signature && !verifySignature(rawBody, signature, process.env.LINE_CHANNEL_SECRET)) {
    console.error('[Webhook] Invalid signature');
    return res.status(403).send('Forbidden');
  }

  const events = req.body.events || [];
  console.log('[Webhook] ' + events.length + ' event(s) at ' + new Date().toISOString());

  for (const event of events) {
    handleEvent(event).catch(err => {
      console.error('[Webhook] Event exception:');
      console.error(err.stack);
    });
  }

  res.status(200).send('OK');
});

// ─── Admin APIs ───

app.post('/admin/note', (req, res) => {
  const { userId, noteName } = req.body || {};
  if (!userId || typeof noteName !== 'string') {
    return res.status(400).json({ error: 'userId and noteName required' });
  }
  const user = getUser(userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  setNoteName(userId, noteName.trim());
  res.json({ ok: true, noteName: noteName.trim() });
});

app.get('/admin/users', (_req, res) => {
  res.json(getAllUsers());
});

app.get('/admin/user/:userId', (req, res) => {
  const user = getUser(req.params.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user);
});

app.get('/health', (_req, res) => {
  const q = getQueueStatus();
  const c = getCacheStatus();
  res.json({
    status: 'ok',
    time: new Date().toISOString(),
    queue: q,
    cache: c,
    mode: 'pure-messaging-api',
  });
});

// ─── Render 免費版保活：每 5 分鐘被外部 cron ping 一次 ───
app.get('/ping', (_req, res) => {
  res.send('pong');
});

async function handleEvent(event) {
  if (event.type !== 'message' || event.source.type !== 'user') return;

  const userId      = event.source.userId;
  const replyToken  = event.replyToken;
  const messageText = (event.message.text || '').trim();
  const messageId   = event.message.id;

  if (!messageText) return;

  const displayName = await getDisplayName(userId);
  const user = getOrCreateUser(userId, displayName);
  const nameToUse = user.note_name || user.line_name;

  console.log('[Webhook] From ' + nameToUse + ': ' + messageText);

  await enqueueMessage({
    userId,
    userName: nameToUse,
    messageText,
    messageId,
    timestamp: Date.now(),
    replyToken,
  });
}

const PORT = process.env.PORT || process.env.WEBHOOK_PORT || 3000;
app.listen(PORT, () => {
  console.log('LINE Bot Webhook listening on port ' + PORT);
  console.log('Waiting for LINE events...');
});

export default app;