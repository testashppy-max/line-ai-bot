/**
 * LINE User Database - SQLite persistent store (better-sqlite3)
 */

import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.USERS_DB || path.join(__dirname, '../data/users.db');

let _db = null;

function getDb() {
  if (_db) return _db;

  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  _db = new Database(DB_PATH);
  _db.pragma('journal_mode = WAL');
  _db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      user_id   TEXT PRIMARY KEY,
      line_name TEXT    NOT NULL,
      note_name TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    )
  `);
  _db.exec(`CREATE INDEX IF NOT EXISTS idx_line_name ON users(line_name)`);
  return _db;
}

export function getOrCreateUser(userId, lineName) {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);

  if (existing) {
    if (existing.line_name !== lineName) {
      db.prepare('UPDATE users SET line_name = ? WHERE user_id = ?').run(lineName, userId);
      existing.line_name = lineName;
    }
    return { ...existing, is_new: false };
  }

  db.prepare('INSERT INTO users (user_id, line_name) VALUES (?, ?)').run(userId, lineName);
  return db.prepare('SELECT * FROM users WHERE user_id = ?').get(userId);
}

export function setNoteName(userId, noteName) {
  getDb().prepare('UPDATE users SET note_name = ? WHERE user_id = ?').run(noteName, userId);
}

export function getUser(userId) {
  return getDb().prepare('SELECT * FROM users WHERE user_id = ?').get(userId) || null;
}

export function getDisplayName(userId) {
  const user = getUser(userId);
  return user ? (user.note_name || user.line_name || userId) : userId;
}

export function getSearchName(userId, fallbackLineName) {
  const user = getUser(userId);
  return user ? (user.note_name || user.line_name || fallbackLineName) : fallbackLineName;
}

export function getAllUsers() {
  return getDb().prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 100').all();
}