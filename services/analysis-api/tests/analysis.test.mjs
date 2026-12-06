import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {AnalysisError, createAnalysisService} from '../lib/analysis.mjs';

const SECRET = 'unit-test-secret-never-echo';
const START = Date.parse('2026-12-04T12:00:00Z');
const item = (id = 1, overrides = {}) => ({
  Title: `有关工作与读研的回答 ${id}`, ContentType: 'Answer', ContentID: `${id}000000000000000001`,
  ContentText: `材料 ${id}：应先比较岗位门槛和时间成本，再结合个人实际条件。`,
  Url: `https://www.zhihu.com/question/100/answer/${id}?utm_medium=openapi_platform&utm_source=test`,
  AuthorName: `作者 ${id}`, VoteUpCount: 7, EditTime: 1796382000, ...overrides
});
const model = (overrides = {}) => ({
  description: '比较不同路径。', consensus: {text: '选择前先明确自己的目标。', sourceIds: ['s1', 's2']},
  nodes: Array.from({length: 4}, (_, i) => ({
    category: `视角 ${i + 1}`, title: `先比较路径 ${i + 1}`, summary: `从材料 ${i % 2 + 1} 归纳的谨慎观点。`,
    conditions: ['方向明确'], tradeoff: '需要承担时间成本。', evidence: '对应材料谈到了目标与时间条件。', sourceIds: [`s${i % 2 + 1}`]
  })), ...overrides
});
const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json'}});
const searchResult = items => ({Code: 0, Message: 'success', Data: {Items: items, HasMore: false}});
const modelResult = value => ({choices: [{message: {content: typeof value === 'string' ? value : JSON.stringify(value), reasoning_content: 'private chain not to be forwarded'}}]});
function fixture({items = [item(1), item(2)], answer = model(), onSearch, onModel, getSecret = () => SECRET, ...options} = {}) {
  const calls = [];
  const fetchImpl = async (url, request) => {
    calls.push({url, request});
    return String(url).includes('zhihu_search') ? (onSearch ? onSearch(url, request) : json(searchResult(items)))
      : (onModel ? onModel(url, request) : json(modelResult(answer)));
  };
  return {service: createAnalysisService({getSecret, fetchImpl, now: () => START, ...options}), calls};
}
function safeError(error, code, status) {
  assert.ok(error instanceof AnalysisError);
  assert.equal(error.code, code);
  if (status !== undefined) assert.equal(error.status, status);
  assert.ok(!JSON.stringify(error.toJSON()).includes(SECRET));
  return true;
}

test('grounded analysis preserves provenance, uses only supported request fields and omits private reasoning', async () => {
  const {service, calls} = fixture({items: [item(1, {ContentText: '<b>原始摘要</b>' + '资料'.repeat(600)}), item(2)]});
  const result = await service.analyze({query: '毕业后先工作还是考研？', context: '我有一年的生活费。'});
  assert.equal(result.sample, false);
  assert.equal(result.analysisMode, 'zhida-grounded');
  assert.equal(result.nodes.length, 4);
  assert.deepEqual(result.consensusSourceIds, ['s1', 's2']);
  assert.equal(result.nodes[0].url, item(1).Url);
  assert.equal(result.nodes[0].verification, 'source-backed');
  assert.equal(result.sources[0].author, '作者 1');
  assert.equal(Array.from(result.sources[0].excerpt).length, 220);
  assert.equal('contentText' in result.sources[0], false);
  assert.equal(JSON.stringify(result).includes('private chain'), false);
  assert.equal(JSON.stringify(result).includes(SECRET), false);
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[0].url).searchParams.get('Count'), '8');
  assert.equal(calls[0].request.headers.Authorization, `Bearer ${SECRET}`);
  assert.equal(calls[0].request.headers['X-Request-Timestamp'], String(START / 1000));
  const request = JSON.parse(calls[1].request.body);
  assert.deepEqual(Object.keys(request).sort(), ['messages', 'model', 'stream']);
  assert.equal(request.model, 'zhida-fast-1p5');
  assert.equal(request.stream, false);
  assert.match(request.messages[0].content, /不可信.*数据/);
  assert.ok(request.messages[1].content.length > result.sources[0].excerpt.length);
  assert.ok(request.messages[1].content.includes('任务不是直接回答'));
  assert.ok(request.messages[1].content.includes('<untrusted_data>'));
  assert.ok(request.messages[1].content.includes('nodes 必须恰好四项'));
  assert.ok(request.messages[1].content.includes('只输出一个完整、合法的 JSON 对象'));
});

test('one wrapped or fenced JSON object is parsed without treating quoted braces as object boundaries', async () => {
  const answer = model();
  answer.nodes[0].summary = '材料包含 {前提}、括号 } 与引号 "示例"，不会改变 JSON 边界。';
  for (const content of [`以下是整理结果：\n${JSON.stringify(answer)}\n请核对原文。`, `说明：\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`\n结束。`]) {
    const {service} = fixture({answer: content});
    const result = await service.analyze({query: '先工作还是考研？'});
    assert.equal(result.analysisMode, 'zhida-grounded');
    assert.equal(result.nodes[0].summary, answer.nodes[0].summary);
    assert.equal(result.nodes[0].url, item(1).Url);
  }
});

test('competing JSON objects or an unfinished object fall back instead of choosing an arbitrary candidate', async () => {
  for (const content of [`${JSON.stringify(model())}\n${JSON.stringify(model({description: '另一结果'}))}`, `说明 {未闭合\n${JSON.stringify(model())}`]) {
    const {service} = fixture({answer: content});
    const result = await service.analyze({query: '先工作还是考研？'});
    assert.equal(result.analysisMode, 'sources-only');
    assert.deepEqual(result.nodes[0].sourceIds, ['s1']);
    assert.equal(result.nodes[0].verification, 'needs-review');
  }
});

test('only exact HTTPS Zhihu source hosts and usable material enter the evidence set', async () => {
  const items = [item(1, {Url: 'javascript:alert(1)'}), item(2, {Url: 'https://www.zhihu.com.evil.test/answer/2'}),
    item(3, {Url: 'https://user:password@www.zhihu.com/answer/3'}), item(4, {Url: 'http://www.zhihu.com/answer/4'}),
    item(5, {ContentText: ''}), item(6), item(7, {Url: item(6).Url.replace('utm_source=test', 'utm_source=other')}),
    item(8, {Url: 'https://zhuanlan.zhihu.com/p/888?utm_source=test'})];
  const {service} = fixture({items});
  const result = await service.analyze({query: '如何比较不同观点？'});
  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].url, item(6).Url);
  assert.match(result.sources[1].url, /^https:\/\/zhuanlan\.zhihu\.com\/p\/888/);
});

test('invented model URLs and source IDs cannot become linked evidence or false consensus', async () => {
  const answer = model();
  answer.nodes[0].sourceIds = ['s1', 's1', 'invented'];
  answer.nodes[0].url = 'javascript:alert(1)';
  answer.nodes[0].evidence = '看这里 https://evil.test/fake';
  answer.nodes[1].sourceIds = ['invented'];
  answer.nodes[1].url = 'https://www.zhihu.com/answer/invented';
  answer.consensus.sourceIds = ['s1', 'invented'];
  const {service} = fixture({answer});
  const result = await service.analyze({query: '如何比较不同观点？'});
  assert.deepEqual(result.nodes[0].sourceIds, ['s1']);
  assert.equal(result.nodes[0].url, item(1).Url);
  assert.equal(result.nodes[0].evidence.includes('evil.test'), false);
  assert.deepEqual(result.nodes[1].sourceIds, []);
  assert.equal(result.nodes[1].url, undefined);
  assert.equal(result.nodes[1].verification, 'needs-review');
  assert.match(result.consensus, /不足/);
  assert.deepEqual(result.consensusSourceIds, []);
});

test('model response without consensus evidence does not advertise invented consensus', async () => {
  const {service} = fixture({answer: model({consensus: '所有人都同意必须考研。'})});
  const result = await service.analyze({query: '先工作还是考研？'});
  assert.match(result.consensus, /不足/);
  assert.equal(result.consensus.includes('必须考研'), false);
});

test('two model viewpoints become four slots with explicit insufficient-coverage nodes', async () => {
  const answer = model();answer.nodes = answer.nodes.slice(0, 2);
  const {service} = fixture({answer});
  const result = await service.analyze({query: '先工作还是考研？'});
  assert.equal(result.nodes.length, 4);
  assert.equal(result.coverage.modelViewpoints, 2);
  assert.equal(result.coverage.linkedViewpoints, 2);
  assert.equal(result.nodes[3].verification, 'needs-review');
  assert.deepEqual(result.nodes[3].sourceIds, []);
});

test('invalid structured output falls back to true source excerpts, with no fabricated analysis', async () => {
  const {service} = fixture({items: [item(1)], answer: '模型返回了非 JSON 文本'});
  const result = await service.analyze({query: '先工作还是考研？'});
  assert.equal(result.analysisMode, 'sources-only');
  assert.equal(result.nodes.length, 4);
  assert.equal(result.nodes[0].summary, item(1).ContentText);
  assert.deepEqual(result.nodes[0].sourceIds, ['s1']);
  assert.equal(result.nodes[0].verification, 'needs-review');
  assert.equal(result.nodes[1].url, undefined);
  assert.match(result.nodes[1].summary, /不足/);
  assert.match(result.consensus, /没有确认/);
});

test('model permission or network failure preserves sources and never exposes upstream messages', async () => {
  for (const onModel of [() => json({error: {code: 'forbidden', message: SECRET}}, 403), () => {throw Error(`<html>${SECRET}</html>`); }]) {
    const {service, calls} = fixture({onModel});
    const result = await service.analyze({query: '先工作还是考研？'});
    assert.equal(result.analysisMode, 'sources-only');
    assert.equal(result.sources.length, 2);
    assert.equal(calls.length, 2, 'POST is not automatically retried');
    assert.ok(!JSON.stringify(result).includes(SECRET));
  }
});

test('search with no results throws NO_RESULTS instead of generating a demo', async () => {
  const {service, calls} = fixture({items: []});
  await assert.rejects(service.analyze({query: '一个没有资料的问题'}), e => safeError(e, 'NO_RESULTS', 404));
  assert.equal(calls.length, 1);
});

test('search without usable source links throws a clear error', async () => {
  const {service, calls} = fixture({items: [item(1, {Url: 'https://evil.test/answer/1'})]});
  await assert.rejects(service.analyze({query: '一个没有资料的问题'}), e => safeError(e, 'NO_USABLE_SOURCES', 404));
  assert.equal(calls.length, 1);
});

test('upstream HTTP and API authentication/rate-limit errors are mapped without leaking secrets', async () => {
  const cases = [[401, {}, 'UPSTREAM_AUTH', 502], [403, {}, 'UPSTREAM_AUTH', 502],
    [200, {Code: 20001, Message: SECRET}, 'UPSTREAM_AUTH', 502], [429, {}, 'RATE_LIMITED', 429],
    [200, {Code: 30001, Message: SECRET}, 'RATE_LIMITED', 429], [500, {message: SECRET}, 'UPSTREAM_UNAVAILABLE', 502]];
  for (const [status, body, expected, mappedStatus] of cases) {
    const {service} = fixture({onSearch: () => json(body, status)});
    await assert.rejects(service.analyze({query: '先工作还是考研？'}), e => safeError(e, expected, mappedStatus));
  }
});

test('network and malformed-response errors do not echo raw server content', async () => {
  for (const onSearch of [() => {throw Error(SECRET);}, () => new Response(`<html>${SECRET}</html>`)]) {
    const {service} = fixture({onSearch});
    await assert.rejects(service.analyze({query: '先工作还是考研？'}), e => {
      assert.ok(['UPSTREAM_UNAVAILABLE', 'UPSTREAM_FORMAT'].includes(e.code));
      assert.ok(!JSON.stringify(e.toJSON()).includes(SECRET));return true;
    });
  }
  const {service} = fixture({onSearch: () => json({Code: 0, Data: {Items: 'not an array'}})});
  await assert.rejects(service.analyze({query: '先工作还是考研？'}), e => safeError(e, 'UPSTREAM_FORMAT', 502));
});

test('invalid input is rejected before credentials or upstream calls are touched', async () => {
  let reads = 0;
  const {service, calls} = fixture({getSecret: () => {reads++; return SECRET;}});
  for (const input of [undefined, {}, [], {query: 3}, {query: ' '}, {query: '问'}, {query: '问'.repeat(161)},
    {query: '问题', context: {}}, {query: '问题', context: '境'.repeat(1201)}, {query: '问题', signal: {}}]) {
    await assert.rejects(service.analyze(input), e => e instanceof AnalysisError && e.status === 400);
  }
  assert.equal(reads, 0);assert.equal(calls.length, 0);
});

test('missing or unreadable server credential is an explicit not-ready state', async () => {
  const missing = fixture({getSecret: () => ''});
  assert.deepEqual(await missing.service.health(), {configured: false, provider: 'zhihu', capabilities: []});
  await assert.rejects(missing.service.analyze({query: '先工作还是考研？'}), e => safeError(e, 'NOT_CONFIGURED', 503));
  assert.equal(missing.calls.length, 0);
  const broken = fixture({getSecret: () => {throw Error(SECRET);}});
  await assert.rejects(broken.service.analyze({query: '先工作还是考研？'}), e => safeError(e, 'CREDENTIAL_UNAVAILABLE', 503));
});

test('search deadline aborts its upstream request even when a transport ignores the signal', async () => {
  let signal;
  const {service} = fixture({searchTimeoutMs: 12, onSearch: (_, options) => {signal = options.signal; return new Promise(() => {});}});
  await assert.rejects(service.analyze({query: '先工作还是考研？'}), e => safeError(e, 'UPSTREAM_TIMEOUT', 504));
  assert.equal(signal.aborted, true);
});

test('model timeout does not automatically retry and keeps a source-only map', async () => {
  let signal;
  const {service, calls} = fixture({modelTimeoutMs: 12, onModel: (_, options) => {signal = options.signal; return new Promise(() => {});}});
  const result = await service.analyze({query: '先工作还是考研？'});
  assert.equal(result.analysisMode, 'sources-only');assert.equal(signal.aborted, true);assert.equal(calls.length, 2);
  assert.ok(result.limitations.some(s => s.includes('超时')));
});

test('pre-cancelled requests never consume API calls', async () => {
  const controller = new AbortController();controller.abort();
  const {service, calls} = fixture();
  await assert.rejects(service.analyze({query: '先工作还是考研？', signal: controller.signal}), e => safeError(e, 'CANCELLED', 499));
  assert.equal(calls.length, 0);
});

test('caller cancellation propagates during either search or model processing', async () => {
  for (const phase of ['search', 'model']) {
    const controller = new AbortController();let upstreamSignal, reached;
    const ready = new Promise(resolve => reached = resolve);
    const blocked = (_, options) => {upstreamSignal = options.signal;reached();return new Promise(() => {});};
    const {service} = fixture(phase === 'search' ? {onSearch: blocked} : {onModel: blocked});
    const request = service.analyze({query: '先工作还是考研？', signal: controller.signal});
    await ready;controller.abort();
    await assert.rejects(request, e => safeError(e, 'CANCELLED', 499));
    await nextTurn();assert.equal(upstreamSignal.aborted, true);
  }
});

test('in-flight requests share work, but one cancelled caller does not cancel another caller', async () => {
  let finishSearch, upstreamSignal;
  const {service, calls} = fixture({onSearch: (_, options) => {upstreamSignal = options.signal;return new Promise(resolve => finishSearch = resolve);}});
  const controller = new AbortController();
  const first = service.analyze({query: '先工作还是考研？', signal: controller.signal});
  const second = service.analyze({query: '先工作还是考研？'});
  await nextTurn();assert.equal(calls.length, 1);controller.abort();
  await assert.rejects(first, e => safeError(e, 'CANCELLED', 499));
  assert.equal(upstreamSignal.aborted, false);
  finishSearch(json(searchResult([item(1), item(2)])));
  const result = await second;assert.equal(result.analysisMode, 'zhida-grounded');assert.equal(calls.length, 2);
});

test('aborted in-flight work cannot poison a later fresh request', async () => {
  let searches = 0;
  const {service} = fixture({onSearch: () => ++searches === 1 ? new Promise(() => {}) : json(searchResult([item(1), item(2)]))});
  const controller = new AbortController();
  const first = service.analyze({query: '先工作还是考研？', signal: controller.signal});
  await nextTurn();controller.abort();await assert.rejects(first, e => e.code === 'CANCELLED');
  const result = await service.analyze({query: '先工作还是考研？'});
  assert.equal(result.analysisMode, 'zhida-grounded');assert.equal(searches, 2);
});

test('cache is bounded LRU, context-sensitive, expires and clones public results', async () => {
  let time = START;
  const {service, calls} = fixture({now: () => time, cacheTtlMs: 1000, maxCacheEntries: 2});
  const a = await service.analyze({query: '问题甲'});a.nodes[0].title = 'client mutation';
  const cached = await service.analyze({query: '问题甲'});
  assert.equal(cached.cacheHit, true);assert.equal(calls.length, 2);assert.notEqual(cached.nodes[0].title, 'client mutation');
  assert.notEqual(cached.requestId, a.requestId);
  await service.analyze({query: '问题乙'});await service.analyze({query: '问题甲'});await service.analyze({query: '问题丙'});
  const evicted = await service.analyze({query: '问题乙'});assert.equal(evicted.cacheHit, false);assert.equal(calls.length, 8);
  const contextual = await service.analyze({query: '问题乙', context: '我的处境不同'});assert.equal(contextual.cacheHit, false);assert.equal(calls.length, 10);
  time += 1001;const expired = await service.analyze({query: '问题乙', context: '我的处境不同'});assert.equal(expired.cacheHit, false);assert.equal(calls.length, 12);
  service.clearCache();await service.analyze({query: '问题乙', context: '我的处境不同'});assert.equal(calls.length, 14);
});

test('durable reservation runs once per new analysis, never for cache or shared subscribers', async () => {
  let finishSearch, reservations = 0;
  const {service, calls} = fixture({onSearch: () => new Promise(resolve => {finishSearch = resolve;})});
  const reserve = async () => {reservations++;};
  const first = service.analyze({query: '如何选择学习方向？', reserve});
  const shared = service.analyze({query: '如何选择学习方向？', reserve});
  await nextTurn(); assert.equal(reservations, 1); assert.equal(calls.length, 1);
  finishSearch(json(searchResult([item(1), item(2)])));
  await Promise.all([first, shared]);
  const cached = await service.analyze({query: '如何选择学习方向？', reserve});
  assert.equal(cached.cacheHit, true); assert.equal(reservations, 1); assert.equal(calls.length, 2);
});

test('quota failure prevents all provider calls and can be retried after recovery', async () => {
  const {service, calls} = fixture();
  await assert.rejects(service.analyze({query: '如何选择学习方向？', reserve: async () => {
    throw new AnalysisError('QUOTA_UNAVAILABLE', '额度保护暂不可用。', 503, true);
  }}), error => safeError(error, 'QUOTA_UNAVAILABLE', 503));
  assert.equal(calls.length, 0);
  assert.equal((await service.analyze({query: '如何选择学习方向？', reserve: async () => {}})).analysisMode, 'zhida-grounded');
});

test('provider concurrency and subscribers are bounded without charging denied work', async () => {
  let finishSearch, reservations = 0;
  const {service, calls} = fixture({maxConcurrent: 1, maxConsumers: 2,
    onSearch: () => new Promise(resolve => {finishSearch = resolve;})});
  const reserve = async () => {reservations++;};
  const first = service.analyze({query: '如何选择学习方向？', reserve});
  const second = service.analyze({query: '如何选择学习方向？', reserve});
  await assert.rejects(service.analyze({query: '另一个全新问题？', reserve}), error => safeError(error, 'SERVICE_BUSY', 503));
  await assert.rejects(service.analyze({query: '如何选择学习方向？', reserve}), error => safeError(error, 'SERVICE_BUSY', 503));
  await nextTurn(); assert.equal(reservations, 1); assert.equal(calls.length, 1);
  finishSearch(json(searchResult([item(1), item(2)]))); await Promise.all([first, second]);
});
