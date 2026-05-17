/**
 * LINE AI Bot - Local Knowledge Cache System
 * 使用 SQLite 存放新聞、體育、財經、天氣等本地快取
 * 每10分鐘由 scheduler 更新一次
 */

import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.CACHE_DB || path.join(__dirname, '../data/cache.db');

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    initSchema();
  }
  return db;
}

function initSchema() {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS news_cache (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      category   TEXT NOT NULL,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      source     TEXT,
      url        TEXT,
      fetched_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sports_cache (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      sport      TEXT NOT NULL,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      score      TEXT,
      teams      TEXT,
      fetched_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS finance_cache (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol     TEXT NOT NULL,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      price      REAL,
      change_pct REAL,
      fetched_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS weather_cache (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      location   TEXT NOT NULL,
      title      TEXT NOT NULL,
      content    TEXT NOT NULL,
      temp       REAL,
      condition  TEXT,
      fetched_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cache_meta (
      key        TEXT PRIMARY KEY,
      value      TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

// ─── 通用讀取 ───

export function getCache(category, maxAgeMs = 10 * 60 * 1000) {
  const now = Date.now();
  const rows = getDb()
    .prepare(`SELECT * FROM ${category}_cache WHERE (${now} - fetched_at) < ? ORDER BY fetched_at DESC LIMIT 20`)
    .all(maxAgeMs);
  return rows;
}

export function setCache(table, items) {
  const now = Date.now();
  const insert = getDb().prepare(`
    INSERT OR REPLACE INTO ${table} (category, title, content, source, url, fetched_at, updated_at)
    VALUES (@category, @title, @content, @source, @url, @fetched_at, @updated_at)
  `);

  const replace = getDb().prepare(`
    INSERT OR REPLACE INTO ${table} (sport, title, content, score, teams, fetched_at, updated_at)
    VALUES (@sport, @title, @content, @score, @teams, @fetched_at, @updated_at)
  `);

  const deleteOld = getDb().prepare(`DELETE FROM ${table} WHERE fetched_at < ?`);

  const deleteOldWeather = getDb().prepare(`DELETE FROM ${table} WHERE fetched_at < ?`);
  const insertWeather = getDb().prepare(`
    INSERT OR REPLACE INTO ${table} (location, title, content, temp, condition, fetched_at, updated_at)
    VALUES (@location, @title, @content, @temp, @condition, @fetched_at, @updated_at)
  `);

  const insertFinance = getDb().prepare(`
    INSERT OR REPLACE INTO ${table} (symbol, title, content, price, change_pct, fetched_at, updated_at)
    VALUES (@symbol, @title, @content, @price, @change_pct, @fetched_at, @updated_at)
  `);

  const insertSports = getDb().prepare(`
    INSERT OR REPLACE INTO ${table} (sport, title, content, score, teams, fetched_at, updated_at)
    VALUES (@sport, @title, @content, @score, @teams, @fetched_at, @updated_at)
  `);

  const insertNews = getDb().prepare(`
    INSERT OR REPLACE INTO ${table} (category, title, content, source, url, fetched_at, updated_at)
    VALUES (@category, @title, @content, @source, @url, @fetched_at, @updated_at)
  `);

  const tableMap = {
    news_cache: insertNews,
    sports_cache: insertSports,
    finance_cache: insertFinance,
    weather_cache: insertWeather,
  };

  const inserter = tableMap[table];
  if (!inserter) return;

  const tx = getDb().transaction(() => {
    deleteOld.run(now - 24 * 60 * 60 * 1000); // 刪除 24h 以上
    for (const item of items) {
      inserter.run({ ...item, fetched_at: now, updated_at: now });
    }
  });

  tx();
}

export function getCacheMeta(key) {
  const row = getDb().prepare('SELECT value, updated_at FROM cache_meta WHERE key = ?').get(key);
  return row ? { value: row.value, updated_at: row.updated_at } : null;
}

export function setCacheMeta(key, value) {
  getDb().prepare(`
    INSERT OR REPLACE INTO cache_meta (key, value, updated_at)
    VALUES (?, ?, ?)
  `).run(key, value, Date.now());
}

export function getCacheStatus() {
  const now = Date.now();
  const tables = ['news_cache', 'sports_cache', 'finance_cache', 'weather_cache'];
  const status = {};

  for (const t of tables) {
    const rows = getDb().prepare(`SELECT COUNT(*) as cnt, MAX(fetched_at) as latest FROM ${t}`).get();
    const age = rows.latest ? Math.round((now - rows.latest) / 1000) : null;
    status[t] = { count: rows.cnt, latest_age_sec: age };
  }

  return status;
}

// ─── 便捷快速查詢 ───

export function getNewsCache(maxAgeMs = 10 * 60 * 1000) {
  return getCache('news', maxAgeMs);
}

export function getSportsCache(maxAgeMs = 10 * 60 * 1000) {
  return getCache('sports', maxAgeMs);
}

export function getFinanceCache(maxAgeMs = 10 * 60 * 1000) {
  return getCache('finance', maxAgeMs);
}

export function getWeatherCache(maxAgeMs = 10 * 60 * 1000) {
  return getCache('weather', maxAgeMs);
}

export function getAllCachedData() {
  return {
    news:    getNewsCache(),
    sports:   getSportsCache(),
    finance:  getFinanceCache(),
    weather:  getWeatherCache(),
  };
}