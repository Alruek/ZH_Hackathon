import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {boundedInteger, createQuotaLimiter, hashClientAddress} from '../lib/limits.mjs';

const schema = await readFile(new URL('../migrations/0001_rate_limits.sql', import.meta.url), 'utf8');
const limitError = error => error.code === 'ANALYSIS_QUOTA' && error.status === 429;
function sqliteD1() {
  const sqlite = new DatabaseSync(':memory:'); sqlite.exec(schema);
  const calls = [];
  const db = {prepare(sql) {return {bind(...values) {calls.push({sql, values}); return {
    async all() {return {success: true, results: sqlite.prepare(sql).all(...values)};},
    async run() {sqlite.prepare(sql).run(...values); return {success: true};}
  };}};}};
  return {db, sqlite, calls};
}

test('Sites migration journal resolves the same tested standalone SQL', async () => {
  const journal = JSON.parse(await readFile(new URL('../drizzle/meta/_journal.json', import.meta.url), 'utf8'));
  assert.equal(journal.version, '7'); assert.equal(journal.dialect, 'sqlite');
  assert.equal(journal.entries.length, 1);
  assert.deepEqual(journal.entries[0], {idx: 0, version: '6', when: 1796515200000, tag: '0000_rate_limits', breakpoints: true});
  const published = await readFile(new URL(`../drizzle/${journal.entries[0].tag}.sql`, import.meta.url), 'utf8');
  assert.equal(published, schema);
  assert.equal(published.split('--> statement-breakpoint').length, 2);
});

test('identity buckets contain keyed digest rather than raw client addresses', async () => {
  const first = await hashClientAddress('192.0.2.1', 'test-only-key');
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(first, await hashClientAddress('192.0.2.1', 'test-only-key'));
  assert.notEqual(first, await hashClientAddress('192.0.2.1', 'different-test-key'));
  assert.notEqual(first, await hashClientAddress('192.0.2.2', 'test-only-key'));
  assert.equal(boundedInteger('100000', 3, 1, 20), 3);
  assert.equal(boundedInteger('4', 3, 1, 20), 4);
});

test('D1 gates all three counters atomically and shares limits across isolates', async t => {
  const fixture = sqliteD1(); t.after(() => fixture.sqlite.close());
  let now = 0;
  const options = {db: fixture.db, now: () => now, perMinute: 2, perDay: 3, globalPerDay: 4};
  const first = createQuotaLimiter(options), second = createQuotaLimiter(options);
  await first.reserve('client-one'); await second.reserve('client-one');
  const before = fixture.sqlite.prepare('SELECT SUM(request_count) AS total FROM rate_limit_buckets').get().total;
  await assert.rejects(second.reserve('client-one'), limitError);
  assert.equal(fixture.sqlite.prepare('SELECT SUM(request_count) AS total FROM rate_limit_buckets').get().total, before);
  now = 60000; await second.reserve('client-one');
  await assert.rejects(first.reserve('client-one'), limitError);
  await first.reserve('client-two');
  await assert.rejects(second.reserve('client-three'), limitError);
  assert.equal(fixture.sqlite.prepare("SELECT request_count FROM rate_limit_buckets WHERE bucket_key='global-day'").get().request_count, 4);
  now = 86400000; await second.reserve('client-one');
  assert.equal(fixture.sqlite.prepare('SELECT COUNT(*) AS count FROM rate_limit_buckets WHERE expires_at <= ?').get(now).count, 0);
});

test('parallel independent limiter instances never reserve above shared global quota', async t => {
  const fixture = sqliteD1(); t.after(() => fixture.sqlite.close());
  const jobs = Array.from({length: 12}, (_, index) => createQuotaLimiter({db: fixture.db, now: () => 0, globalPerDay: 5}).reserve(`client-${index}`));
  const results = await Promise.allSettled(jobs);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 5);
  assert.ok(results.filter(result => result.status === 'rejected').every(result => limitError(result.reason)));
  assert.equal(fixture.sqlite.prepare("SELECT request_count FROM rate_limit_buckets WHERE bucket_key='global-day'").get().request_count, 5);
});

test('D1 errors, missing migrations, malformed results and timeouts fail closed', async () => {
  const unavailable = error => error.code === 'QUOTA_UNAVAILABLE' && error.status === 503 && !error.publicMessage.includes('private');
  for (const value of [new Error('private-database-detail'), {success: false}, {success: true}, {success: true, results: [{}]}]) {
    const db = {prepare() {return {bind() {return {all: async () => {if (value instanceof Error) throw value; return value;}};}};}};
    await assert.rejects(createQuotaLimiter({db}).reserve('client'), unavailable);
  }
  const missing = new DatabaseSync(':memory:');
  try {
    const db = {prepare(sql) {return {bind(...values) {return {all: async () => ({results: missing.prepare(sql).all(...values)})};}};}};
    await assert.rejects(createQuotaLimiter({db}).reserve('client'), unavailable);
  } finally {missing.close();}
  const hanging = {prepare() {return {bind() {return {all: () => new Promise(() => {})};}};}};
  await assert.rejects(createQuotaLimiter({db: hanging, databaseTimeoutMs: 8}).reserve('client'), unavailable);
});

test('memory fallback respects minute/day/global budgets and fails closed at capacity', async () => {
  let now = 0;
  const limiter = createQuotaLimiter({now: () => now, perMinute: 1, perDay: 2, globalPerDay: 3});
  assert.equal(limiter.mode, 'isolate');
  await limiter.reserve('one'); await assert.rejects(limiter.reserve('one'), limitError);
  now = 60000; await limiter.reserve('one');
  now = 120000; await assert.rejects(limiter.reserve('one'), limitError);
  await limiter.reserve('two'); await assert.rejects(limiter.reserve('three'), limitError);
  now = 86400000; await limiter.reserve('one');
  const bounded = createQuotaLimiter({maxBuckets: 3, now: () => 0});
  await bounded.reserve('one');
  await assert.rejects(bounded.reserve('two'), error => error.code === 'SERVICE_BUSY');
  const controller = new AbortController(); controller.abort();
  await assert.rejects(bounded.reserve('one', controller.signal), error => error.code === 'CANCELLED');
});
