/**
 * LINE Hybrid Bot - 訊息佇列
 * 
 * 功能：
 * 1. 將收到的訊息加入佇列（enqueue）
 * 2. Worker 取出訊息處理（dequeue）
 * 3. 記錄已處理的訊息 ID（避免重複）
 * 4. 每個使用者有獨立佇列（避免一個用戶卡住影響其他人）
 * 
 * 儲存：JSON 檔案（無 Redis 情況下最簡單的方案）
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const QUEUE_FILE = process.env.QUEUE_FILE || path.join(__dirname, '../data/queue.json');
const PROCESSED_FILE = process.env.PROCESSED_FILE || path.join(__dirname, '../data/processed.json');
const MAX_PROCESSED = 5000; // 最多記錄多少已處理訊息（避免檔案過大）

// ─── 工具函式：安全讀寫 JSON 檔案 ───
function readJSON(filePath, defaultValue = []) {
  try {
    if (!fs.existsSync(filePath)) return defaultValue;
    const content = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(content);
  } catch (e) {
    console.error(`[Queue] Error reading ${filePath}:`, e.message);
    return defaultValue;
  }
}

function writeJSON(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    return true;
  } catch (e) {
    console.error(`[Queue] Error writing ${filePath}:`, e.message);
    return false;
  }
}

// ─── 已處理訊息記錄（用來避免重複）───
export function isProcessed(messageId) {
  const processed = readJSON(PROCESSED_FILE, []);
  return processed.includes(messageId);
}

export function markProcessed(messageId) {
  let processed = readJSON(PROCESSED_FILE, []);
  processed.push(messageId);
  // 保持陣列在合理大小
  if (processed.length > MAX_PROCESSED) {
    processed = processed.slice(-MAX_PROCESSED);
  }
  writeJSON(PROCESSED_FILE, processed);
}

// ─── 佇列操作 ───

/**
 * 將訊息加入佇列
 * @param {Object} msg - 訊息物件 { userId, userName, messageText, messageId, timestamp }
 */
export async function enqueueMessage(msg) {
  // 避免重複加入
  if (isProcessed(msg.messageId)) {
    console.log(`[Queue] Duplicate message ${msg.messageId}, skipping enqueue`);
    return false;
  }

  const queue = readJSON(QUEUE_FILE, []);
  
  // 檢查是否已在佇列中（避免網路重試導致重複）
  const alreadyInQueue = queue.find(m => m.messageId === msg.messageId);
  if (alreadyInQueue) {
    console.log(`[Queue] Message ${msg.messageId} already in queue`);
    return false;
  }

  const queueItem = {
    id: uuidv4(),
    ...msg,
    status: 'pending', // pending | processing | done | failed
    enqueuedAt: Date.now(),
    attempts: 0,
  };

  queue.push(queueItem);
  
  // 按時間排序（確保順序）
  queue.sort((a, b) => a.enqueuedAt - b.enqueuedAt);
  
  writeJSON(QUEUE_FILE, queue);
  console.log(`[Queue] Enqueued: ${msg.messageId} (user=${msg.userId}, queue size=${queue.length})`);
  return true;
}

/**
 * 取得下一個待處理的訊息（依 user 分組，每個 user 一次只處理一條）
 * @param {string} excludeUserId - 要排除的使用者 ID（目前在處理的）
 */
export function dequeueMessage(excludeUserId = null) {
  const queue = readJSON(QUEUE_FILE, []);
  
  // 找第一個 pending 的訊息，且不是排除中的 user
  const index = queue.findIndex(
    m => m.status === 'pending' && m.userId !== excludeUserId
  );

  if (index === -1) {
    return null;
  }

  const item = queue[index];
  item.status = 'processing';
  item.processingSince = Date.now();
  item.attempts += 1;

  queue[index] = item;
  writeJSON(QUEUE_FILE, queue);

  console.log(`[Queue] Dequeued: ${item.messageId} (user=${item.userId}, attempt=${item.attempts})`);
  return item;
}

/**
 * 標記訊息為已完成
 * @param {string} itemId - 佇列項目的 UUID (id 欄位)
 */
export function markDone(itemId) {
  const queue = readJSON(QUEUE_FILE, []);
  const index = queue.findIndex(m => m.id === itemId);
  if (index !== -1) {
    const item = queue[index];
    queue.splice(index, 1); // 從佇列移除
    writeJSON(QUEUE_FILE, queue);
    markProcessed(item.messageId); // 用正確的 LINE messageId 記錄已處理
    console.log(`[Queue] Removed ${itemId} (LINE msgId=${item.messageId})`);
  } else {
    console.warn(`[Queue] markDone: item ${itemId} not found in queue`);
  }
}

/**
 * 標記訊息為失敗（可重試）
 * @param {string} itemId - 佇列項目的 UUID (id 欄位)
 * @param {string} error - 錯誤訊息
 */
export function markFailed(itemId, error = '') {
  const queue = readJSON(QUEUE_FILE, []);
  const index = queue.findIndex(m => m.id === itemId);
  if (index !== -1) {
    queue[index].status = 'pending';
    queue[index].lastError = error;
    queue[index].processingSince = null;
    writeJSON(QUEUE_FILE, queue);
  }
  console.error(`[Queue] Marked failed: ${itemId} - ${error}`);
}

/**
 * 取得佇列狀態
 */
export function getQueueStatus() {
  const queue = readJSON(QUEUE_FILE, []);
  const processed = readJSON(PROCESSED_FILE, []);
  
  const stats = {
    pending: queue.filter(m => m.status === 'pending').length,
    processing: queue.filter(m => m.status === 'processing').length,
    total: queue.length,
    processedCount: processed.length,
  };
  
  return stats;
}

/**
 * 清理過舊的 processing 訊息（ Worker 崩掉時搶救用）
 */
export function cleanupStale(maxAgeMs = 5 * 60 * 1000) {
  const queue = readJSON(QUEUE_FILE, []);
  const now = Date.now();
  let changed = false;
  
  for (const item of queue) {
    if (item.status === 'processing' && (now - item.processingSince) > maxAgeMs) {
      item.status = 'pending';
      item.processingSince = null;
      item.attempts += 1;
      changed = true;
      console.log(`[Queue] Stale item ${item.id} reset to pending (age=${Math.round((now - item.processingSince)/1000)}s)`);
    }
  }
  
  if (changed) writeJSON(QUEUE_FILE, queue);
}

// ─── 每隔一段時間清理過舊的 processing ───
setInterval(() => {
  cleanupStale();
}, 60 * 1000); // 每分鐘檢查一次
