// SQLite 初始化（Node 内置 node:sqlite，零第三方依赖）。
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

export const SYNC_COLLECTIONS = new Set(['todos', 'exams', 'ledger', 'custom_deadlines', 'notes'])

export function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(path.join(dataDir, 'files'), { recursive: true })
  const db = new DatabaseSync(path.join(dataDir, 'zlk-cloud.db'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass_hash TEXT NOT NULL,
      nickname TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS sync_items (
      user_id TEXT NOT NULL,
      coll TEXT NOT NULL,
      item_id TEXT NOT NULL,
      data_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, coll, item_id)
    );
    CREATE INDEX IF NOT EXISTS idx_sync_user_updated ON sync_items(user_id, updated_at);

    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'note',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      price_cents INTEGER NOT NULL DEFAULT 0,
      course TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'published',
      likes INTEGER NOT NULL DEFAULT 0,
      file_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_posts_status_created ON posts(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      parent_id TEXT,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      text TEXT NOT NULL,
      likes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'visible',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at);

    CREATE TABLE IF NOT EXISTS likes (
      user_id TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      PRIMARY KEY (user_id, target_type, target_id)
    );

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      name TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      size INTEGER NOT NULL,
      mime TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      post_id TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_files_owner ON files(owner_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS unlock_orders (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      buyer_id TEXT NOT NULL,
      seller_id TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      voucher_no TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      reviewed_by TEXT,
      refunded_at INTEGER,
      refund_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_orders_buyer ON unlock_orders(buyer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_seller ON unlock_orders(seller_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS balances (
      user_id TEXT PRIMARY KEY,
      balance_cents INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS balance_ledger (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      delta_cents INTEGER NOT NULL,
      balance_after_cents INTEGER NOT NULL,
      reason TEXT NOT NULL,
      ref_order_id TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_user ON balance_ledger(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS yuketang_snapshots (
      user_id TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS model_usage (
      user_id TEXT NOT NULL,
      day TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, day)
    );
  `)
  return db
}

export function getPostUnlockState(db, postId, userId, priceCents) {
  if (!userId) return { isOwner: false, unlocked: priceCents === 0, orderStatus: null }
  const post = db.prepare('SELECT author_id FROM posts WHERE id = ?').get(postId)
  const isOwner = Boolean(post && post.author_id === userId)
  if (isOwner || priceCents === 0) return { isOwner, unlocked: true, orderStatus: null }
  const row = db.prepare("SELECT status FROM unlock_orders WHERE post_id = ? AND buyer_id = ? AND status = 'confirmed' ORDER BY reviewed_at DESC LIMIT 1").get(postId, userId)
  const pending = db.prepare('SELECT status FROM unlock_orders WHERE post_id = ? AND buyer_id = ? ORDER BY created_at DESC LIMIT 1').get(postId, userId)
  return { isOwner: false, unlocked: Boolean(row), orderStatus: row ? 'confirmed' : pending ? pending.status : null }
}
