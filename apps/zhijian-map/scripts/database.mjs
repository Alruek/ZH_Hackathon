import {DatabaseSync} from 'node:sqlite';
import {mkdir, open, unlink, chmod} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

/** Snapshot a SQLite database, including committed WAL data, without copying a live WAL file. */
export async function snapshotDatabase(source, destination, {revokeSessions = false} = {}) {
  const from = path.resolve(source), to = path.resolve(destination);
  if (from === to) throw new Error('Source and destination must be different files.');
  if (!/\.(sqlite|db)$/i.test(to)) throw new Error('Use a .sqlite or .db destination.');
  await mkdir(path.dirname(to), {recursive: true, mode: 0o700});
  const reserved = await open(to, 'wx', 0o600); await reserved.close();
  let db;
  try {
    db = new DatabaseSync(from, {readOnly: true});
    db.exec('PRAGMA busy_timeout=10000');
    const integrity = db.prepare('PRAGMA quick_check').get();
    if (Object.values(integrity)[0] !== 'ok') throw new Error('Database integrity check failed.');
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    if (!['users', 'sessions', 'maps'].every(table => tables.has(table))) throw new Error('Not a Zhijian account database.');
    db.prepare('VACUUM INTO ?').run(to);
    if (revokeSessions) {
      const restored = new DatabaseSync(to);
      try { restored.exec('DELETE FROM sessions'); } finally { restored.close(); }
    }
    await chmod(to, 0o600);
  } catch (error) {
    // Only remove the empty destination reserved by this invocation, never an existing backup.
    await unlink(to).catch(() => {});
    throw error;
  } finally { db?.close(); }
  return to;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [mode, source, destination] = process.argv.slice(2);
  if (!['backup', 'restore'].includes(mode) || !source || !destination) {
    console.error('Usage: node scripts/database.mjs backup|restore SOURCE.sqlite NEW_DESTINATION.sqlite');
    process.exitCode = 2;
  } else {
    try { console.log(`${mode} completed: ${await snapshotDatabase(source, destination, {revokeSessions: mode === 'restore'})}`); }
    catch (error) { console.error(error.code === 'EEXIST' ? 'Destination exists; nothing was overwritten.' : 'Database operation failed. Check paths, permissions and database integrity.'); process.exitCode = 1; }
  }
}
