import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {AppError} from './auth.mjs';

export function createStore({dbPath, now = Date.now}) {
  if (dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), {recursive: true, mode: 0o700});
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_record TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf_token TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS maps(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, query TEXT NOT NULL, category TEXT NOT NULL, analysis_mode TEXT NOT NULL, saved INTEGER NOT NULL DEFAULT 0, body_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS maps_owner_time ON maps(user_id,created_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS maps_owner_saved ON maps(user_id,saved,created_at DESC);`);
  const publicUser = row => row ? {id: row.id, username: row.username, displayName: row.display_name, createdAt: row.created_at} : null;
  const record = row => ({id: row.id, title: row.title, query: row.query, category: row.category, saved: Boolean(row.saved), createdAt: row.created_at, updatedAt: row.updated_at, analysisMode: row.analysis_mode});
  const getMapRow = (userId, id) => db.prepare('SELECT * FROM maps WHERE user_id=? AND id=?').get(userId, id);
  function stats(userId) {
    const r = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(saved),0) AS saved FROM maps WHERE user_id=?').get(userId);
    return {total: Number(r.total), saved: Number(r.saved)};
  }
  return {
    getUserByUsername: username => db.prepare('SELECT * FROM users WHERE username=?').get(username),
    createUser({username, displayName, passwordRecord}) {
      const id = randomUUID(), createdAt = new Date(now()).toISOString();
      try { db.prepare('INSERT INTO users(id,username,display_name,password_record,created_at) VALUES(?,?,?,?,?)').run(id, username, displayName, passwordRecord, createdAt); }
      catch (error) {
        if (String(error.code).includes('SQLITE_CONSTRAINT') || /UNIQUE constraint/.test(error.message)) throw new AppError('USERNAME_TAKEN', '这个用户名已被使用，请换一个。', 409);
        throw error;
      }
      return {id, username, displayName, createdAt};
    },
    publicUser,
    updateProfile(userId, displayName) {
      db.prepare('UPDATE users SET display_name=? WHERE id=?').run(displayName, userId);
      return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(userId));
    },
    changePassword(userId, passwordRecord) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE users SET password_record=? WHERE id=?').run(passwordRecord, userId);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    deleteUser: userId => db.prepare('DELETE FROM users WHERE id=?').run(userId),
    exportAccount(userId) {
      const size = db.prepare('SELECT COALESCE(SUM(length(CAST(body_json AS BLOB))),0) AS bytes FROM maps WHERE user_id=?').get(userId);
      if (size.bytes > 8 * 1024 * 1024) throw new AppError('EXPORT_TOO_LARGE', '档案较多，请打开地图分别导出。', 413);
      return {format: 'zhijian-account', version: 1, exportedAt: new Date(now()).toISOString(),
        user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(userId)),
        records: db.prepare('SELECT * FROM maps WHERE user_id=? ORDER BY created_at DESC,id DESC').all(userId)
          .map(row => ({record: record(row), map: JSON.parse(row.body_json)}))};
    },
    putSession({tokenHash, userId, csrfToken, expiresAt}) {
      db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now());
      db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES(?,?,?,?)').run(tokenHash, userId, csrfToken, expiresAt);
    },
    getSession(hash) {
      const row = db.prepare('SELECT s.*,u.username,u.display_name,u.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?').get(hash);
      if (!row) return null;
      if (row.expires_at <= now()) { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash); return null; }
      return {user: {id: row.user_id, username: row.username, displayName: row.display_name, createdAt: row.created_at}, csrfToken: row.csrf_token, expiresAt: Number(row.expires_at)};
    },
    deleteSession: hash => db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash),
    stats,
    saveAnalysis(userId, original) {
      if (stats(userId).total >= 1000) throw new AppError('MAP_STORAGE_LIMIT', '已保存 1000 份档案，请先删除不再需要的记录。', 409);
      const id = randomUUID(), timestamp = new Date(now()).toISOString();
      const map = structuredClone(original); map.analysisId = map.id; map.id = id;
      const body = JSON.stringify(map);
      if (Buffer.byteLength(body) > 512 * 1024) throw new AppError('MAP_TOO_LARGE', '本次分析结果过大，暂时无法保存。', 502);
      db.prepare('INSERT INTO maps(id,user_id,title,query,category,analysis_mode,body_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(id, userId, String(map.title || map.query || '未命名探索').slice(0, 180), String(map.query || '').slice(0, 500), String(map.category || '知乎社区观点').slice(0, 80), String(map.analysisMode || 'unknown').slice(0, 80), body, timestamp, timestamp);
      return {map, record: record(getMapRow(userId, id))};
    },
    listMaps(userId, {scope, limit, cursor, query = ''}) {
      let where = 'user_id=?'; const args = [userId];
      if (scope === 'saved') where += ' AND saved=1';
      if (query) {
        const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
        where += " AND (title LIKE ? ESCAPE '\\' OR query LIKE ? ESCAPE '\\')";
        args.push(pattern, pattern);
      }
      const matches = Number(db.prepare(`SELECT COUNT(*) AS count FROM maps WHERE ${where}`).get(...args).count);
      if (cursor) { where += ' AND (created_at<? OR (created_at=? AND id<?))'; args.push(cursor.createdAt, cursor.createdAt, cursor.id); }
      const rows = db.prepare(`SELECT * FROM maps WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT ?`).all(...args, limit + 1);
      const more = rows.length > limit, items = rows.slice(0, limit).map(record), last = items.at(-1);
      return {items, nextCursor: more && last ? Buffer.from(JSON.stringify({createdAt: last.createdAt, id: last.id})).toString('base64url') : null, stats: stats(userId), matches};
    },
    getMap(userId, id) {
      const row = getMapRow(userId, id);
      return row ? {map: JSON.parse(row.body_json), record: record(row)} : null;
    },
    updateMap(userId, id, saved) {
      const result = db.prepare('UPDATE maps SET saved=?,updated_at=? WHERE user_id=? AND id=?').run(Number(saved), new Date(now()).toISOString(), userId, id);
      return result.changes ? {record: record(getMapRow(userId, id))} : null;
    },
    deleteMap: (userId, id) => Boolean(db.prepare('DELETE FROM maps WHERE user_id=? AND id=?').run(userId, id).changes),
    close: () => db.close()
  };
}
