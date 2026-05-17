/**
 * LINE AI Bot - 主程式
 *
 * 啟動順序：
 * 1. Scheduler（每10分鐘更新本地 cache）
 * 2. Worker（消費佇列，AI 處理）
 * 3. Webhook Server（接收 LINE 事件，寫入佇列）
 */

import dotenv from 'dotenv';
dotenv.config();

import { startScheduler } from './scheduler.js';
import { runWorker } from './worker.js';
import app from './webhook.js';

console.log('═══════════════════════════════════════════════');
console.log('  LINE AI Bot - Pure Messaging API 架構');
console.log('═══════════════════════════════════════════════');
console.log('');

// ─── 啟動排程（本地快取更新）───
console.log('[Main] Starting Scheduler (cache updater)...');
startScheduler();

// ─── 啟動 Worker ───
console.log('[Main] Starting AI Worker...');
const stopWorker = await runWorker('W1');

// ─── Webhook Server 已在 webhook.js 裡 listen() ───
// 所以這支只需要等訊號優雅關閉

process.on('SIGINT', async () => {
  console.log('\n[Main] Shutting down...');
  stopWorker();
  process.exit(0);
});

console.log('[Main] All services started!');
console.log('[Main] Mode: webhook → queue → AI Router → LINE Messaging API');
console.log('[Main] Cache: auto-updated every 10 minutes');
console.log('');