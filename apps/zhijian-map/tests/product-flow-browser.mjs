import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import puppeteer from 'puppeteer-core';

// This suite injects only the upstream analysis boundary. Authentication,
// CSRF, HTTP routing, SQLite ownership and map persistence remain real.
const root = path.resolve(import.meta.dirname, '..');
delete process.env.ZHIHU_ACCESS_SECRET;
const originalFetch = globalThis.fetch;
const blockedUpstreamRequests = [];
globalThis.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    blockedUpstreamRequests.push(url.hostname);
    throw new Error('Browser suite blocked a non-local upstream request.');
  }
  return originalFetch(input, options);
};
const output = path.join(root, 'qa-artifacts');
await mkdir(output, {recursive: true});
const temporary = await mkdtemp(path.join(tmpdir(), 'zhijian-product-flow-'));
const fixtureFile = JSON.parse((await readFile(path.join(root, 'tests/fixtures/map.json'), 'utf8')).replace(/^\uFEFF/, ''));
const fixture = fixtureFile.map || fixtureFile;
assert.equal(fixture.nodes.length, 4, 'The offline fixture needs four viewpoints.');
assert.ok(fixture.sources.length >= 4, 'The offline fixture needs original source links.');

const calls = [];
const analysisService = {
  health() { return {configured: true, provider: 'zhihu', mode: 'live'}; },
  async analyze({query, context = '', signal}) {
    if (signal?.aborted) throw signal.reason || new Error('Analysis cancelled');
    calls.push({query, context});
    const map = structuredClone(fixture);
    map.id = 'qa-analysis-' + calls.length;
    map.query = query; map.title = query; map.central = Array.from(query).slice(0, 24).join('');
    map.context = context; map.sample = false; map.analysisMode = 'zhida-grounded';
    map.generatedAt = new Date().toISOString();
    map.nodes.forEach((node, index) => { node.sourceIds = [map.sources[index].id]; node.verification = 'source-backed'; });
    return map;
  },
};

const {createProductServer} = await import('../server.mjs');
const product = createProductServer({analysisService, dbPath: path.join(temporary, 'accounts.sqlite'), port: 0, host: '127.0.0.1', secureCookies: false});
product.server.listen(0, '127.0.0.1');
await once(product.server, 'listening');
const origin = 'http://127.0.0.1:' + product.server.address().port;
const browser = await puppeteer.launch({executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: process.env.CI ? ['--no-sandbox', '--disable-setuid-sandbox'] : []});
const page = await browser.newPage();
page.setDefaultTimeout(12000);
page.setDefaultNavigationTimeout(30000);
const runtimeErrors = [], results = [], blockedBrowserRequests = [];
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const usernameA = 'qa_a_' + Date.now().toString(36);
const usernameB = 'qa_b_' + Date.now().toString(36);
const password = 'offline-flow-pass-42';
const question = '毕业后先就业还是先考研，怎样比较适用条件？';
const context = '希望先获得收入，同时保留深造选择。';
let recordId;

async function preparePage(target) {
  target.on('pageerror', error => runtimeErrors.push(error.message));
  await target.setRequestInterception(true);
  target.on('request', request => {
    const remoteApi = ['xhr', 'fetch'].includes(request.resourceType()) && new URL(request.url()).origin !== origin;
    if (remoteApi) blockedBrowserRequests.push(new URL(request.url()).origin);
    void (remoteApi ? request.abort('blockedbyclient') : request.continue()).catch(() => {});
  });
}

async function step(name, action) {
  try { await action(); results.push({name, passed: true}); console.log('PASS ' + name); }
  catch (error) {
    results.push({name, passed: false, message: error.message});
    console.error('FAIL ' + name + ': ' + error.message);
    await page.screenshot({path: path.join(output, 'product-flow-failure.png'), fullPage: true}).catch(() => {});
    throw error;
  }
}

async function fill(target, selector, value) {
  await target.waitForSelector(selector, {visible: true});
  await target.click(selector);
  await target.keyboard.down('Control'); await target.keyboard.press('KeyA'); await target.keyboard.up('Control');
  await target.keyboard.press('Backspace');
  await target.keyboard.type(value);
}

async function clickButton(target, label, scope = 'body') {
  const handle = await target.evaluateHandle(({label, scope}) => [...document.querySelectorAll(scope + ' button')]
    .find(button => button.getBoundingClientRect().width && button.textContent.trim().includes(label)), {label, scope});
  const button = handle.asElement();
  assert.ok(button, 'A visible button is required: ' + label);
  await button.click(); await handle.dispose();
}

async function authMode(target, label) { await target.click('#auth-tabs [data-auth-mode="' + (label === '注册' ? 'register' : 'login') + '"]'); }
async function auth(target, mode, username, secret = password) {
  await target.goto(origin + '/login', {waitUntil: 'networkidle0'});
  await target.click('#poster-enter');
  await target.waitForSelector('#entry-dialog[open]', {visible: true});
  await authMode(target, mode);
  await fill(target, '#auth-username', username);
  if (mode === '注册' && await target.$('#auth-display-name')) await fill(target, '#auth-display-name', '离线验收用户');
  await fill(target, '#auth-password', secret);
  await target.click('#auth-submit');
}
async function atHome(target = page) {
  await target.waitForFunction(() => location.pathname === '/home');
  await target.waitForSelector('#home-question', {visible: true});
  await target.waitForFunction(() => window.__knowledgePhysics?.ready === true);
}
async function logout(target = page) {
  await target.click('#logout');
  await target.waitForFunction(() => location.pathname === '/login');
}
async function api(target, pathname, options = {}) {
  return target.evaluate(async ({pathname, options}) => {
    const response = await fetch(pathname, {credentials: 'same-origin', ...options});
    return {status: response.status, body: await response.json()};
  }, {pathname, options});
}
function records(response) {
  assert.equal(response.status, 200);
  const list = response.body.maps ?? response.body.items ?? response.body.records;
  assert.ok(Array.isArray(list), 'The maps API must return a list.');
  return list;
}
async function noOverflow(target, width, name) {
  const dimensions = await target.evaluate(() => ({viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth}));
  assert.ok(dimensions.document <= width + 1 && dimensions.body <= width + 1, name + ' overflows: ' + JSON.stringify(dimensions));
}
async function physicsSnapshot(target = page) {
  return target.evaluate(() => {
    const state = window.__knowledgePhysics;
    const snapshot = typeof state.snapshot === 'function' ? state.snapshot() : null;
    const bodies = [...document.querySelectorAll('#physics-stage [data-physics-id], #physics-stage [data-body-id], #physics-stage .knowledge-object, #physics-stage .physics-object')]
      .map(element => { const rect = element.getBoundingClientRect(); return {x: rect.x, y: rect.y, width: rect.width, height: rect.height}; });
    return {ready: state.ready, paused: state.paused, bodyCount: state.bodyCount, snapshot, bodies};
  });
}
async function rippleSample(target = page, surface = 'poster') {
  return target.evaluate(surface => {
    const state = window[surface === 'poster' ? '__posterRipples' : '__homeRipples'].snapshot();
    const canvas = document.querySelector((surface === 'poster' ? '#login-poster' : '#home-page') + ' .ripple-background');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let hash = 2166136261;
    for (let i = 0; i < pixels.length; i += 4) {
      for (let channel = 0; channel < 4; channel++) hash = Math.imul(hash ^ pixels[i + channel], 16777619);
    }
    return {...state, hash: hash >>> 0, decorative: canvas.getAttribute('aria-hidden'), pointerEvents: getComputedStyle(canvas).pointerEvents};
  }, surface);
}
async function touchTrail(target, points) {
  const session = await target.createCDPSession();
  await session.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [points[0]]});
  for (const point of points.slice(1)) await session.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [point]});
  await session.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  await session.detach();
}

try {
  await preparePage(page);
  await page.setViewport({width: 1440, height: 1000});
  await step('poster has real physics; dragging does not accidentally open login', async () => {
    await page.goto(origin + '/login', {waitUntil: 'networkidle0'});
    await page.waitForFunction(() => window.__posterPhysics?.ready && window.__posterPhysics.snapshot().active);
    assert.equal(await page.$('#scene-host canvas'), null, 'The entrance must not allocate the map WebGL scene.');
    assert.equal(await page.$eval('#entry-dialog', dialog => dialog.open), false);
    assert.ok(await page.evaluate(() => window.__posterPhysics.bodyCount >= 3));
    const object = await page.$('#poster-stage [data-physics-id="0"]');
    const before = await object.boundingBox();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + 70, before.y + before.height / 2 + 45, {steps: 12});
    await wait(130); await page.mouse.up();
    const after = await object.boundingBox();
    assert.ok(Math.hypot(after.x - before.x, after.y - before.y) > 8);
    assert.equal(await page.$eval('#entry-dialog', dialog => dialog.open), false);
    await page.screenshot({path: path.join(output, 'entrance-poster-1440.png'), fullPage: true});
    await page.click('#poster-enter');
    await page.waitForSelector('#entry-dialog[open]', {visible: true});
    assert.equal(await page.evaluate(() => window.__posterPhysics.snapshot().active), false);
    assert.equal(await page.$eval('#entry-experience', element => element.textContent.includes('先体验')), true);
    for (let i=0; i<18; i++) { await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.querySelector('#entry-dialog').contains(document.activeElement)), true); }
    await page.screenshot({path: path.join(output, 'entrance-dialog-1440.png'), fullPage: true});
    await page.keyboard.press('Escape'); await wait(80);
    assert.equal(await page.$eval('#entry-dialog', dialog => dialog.open), false);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'poster-enter');
    assert.equal(await page.evaluate(() => window.__posterPhysics.snapshot().active), true);
    const headline = await page.$eval('#poster-title', element => {const r=element.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
    await page.mouse.click(headline.x, headline.y);
    await page.waitForSelector('#entry-dialog[open]', {visible: true});
    await page.click('#entry-experience');
    await page.waitForFunction(() => location.pathname === '/explore' && !document.querySelector('#entry-dialog').open);
    assert.equal((await api(page, '/api/maps')).status, 401);
    assert.equal(calls.length, 0);
    assert.match(await page.$eval('#data-label', element => element.textContent), /示例|演示/);
  });
  await step('phone poster and modal work with reduced motion', async () => {
    const phone = await browser.newPage(); await preparePage(phone);
    await phone.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
    await phone.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    await phone.goto(origin+'/login',{waitUntil:'networkidle0'});
    await phone.waitForFunction(()=>window.__posterPhysics?.ready);
    assert.equal(await phone.evaluate(()=>window.__posterPhysics.paused),true);
    await phone.waitForFunction(()=>window.__posterRipples?.snapshot().ready);
    const quiet = await rippleSample(phone);
    assert.equal(quiet.reducedMotion, true); assert.equal(quiet.running, false);
    await touchTrail(phone, [{x:200,y:350}, {x:210,y:380}, {x:220,y:410}]);
    await wait(120);
    const quietAfter = await rippleSample(phone);
    assert.equal(quietAfter.frames, quiet.frames);
    assert.equal(quietAfter.hash, quiet.hash, 'Reduced motion must keep the water surface still.');
    await noOverflow(phone,390,'phone poster');
    await phone.screenshot({path:path.join(output,'entrance-poster-390.png'),fullPage:true});
    await phone.click('#poster-enter');
    await phone.waitForSelector('#entry-dialog[open]',{visible:true});
    await phone.click('[data-auth-mode="register"]');
    await noOverflow(phone,390,'phone login modal');
    assert.ok(await phone.$eval('#entry-dialog', element=>element.clientHeight<=innerHeight && element.scrollHeight>=element.clientHeight));
    await phone.screenshot({path:path.join(output,'entrance-dialog-390.png'),fullPage:true});
    await phone.keyboard.press('Escape');
    await phone.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'no-preference'}]);
    await phone.click('#poster-pause');
    await phone.waitForFunction(()=>!window.__posterRipples.snapshot().paused);
    const touchBefore = await rippleSample(phone);
    await touchTrail(phone, [{x:200,y:350}, {x:210,y:380}, {x:220,y:410}]);
    await phone.waitForFunction(count=>window.__posterRipples.snapshot().disturbances>count,{},touchBefore.disturbances);
    assert.notEqual((await rippleSample(phone)).hash,touchBefore.hash,'A touch gesture must disturb the canvas.');
    await noOverflow(phone,390,'phone touch ripples');
    await phone.close();
  });
  await step('poster water responds to the pointer and respects pause, modal and navigation', async () => {
    await page.goto(origin+'/login',{waitUntil:'networkidle0'});
    await page.waitForFunction(()=>window.__posterRipples?.snapshot().active);
    const before=await rippleSample();
    assert.equal(before.decorative,'true');assert.equal(before.pointerEvents,'none');
    const bounds=await page.$eval('#login-poster',element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};});
    await page.mouse.move(bounds.x+bounds.width*.4,bounds.y+bounds.height*.45);
    await page.mouse.move(bounds.x+bounds.width*.52,bounds.y+bounds.height*.55,{steps:12});
    await page.waitForFunction(({frames,disturbances})=>{const s=window.__posterRipples.snapshot();return s.frames>frames&&s.disturbances>disturbances;},{},{frames:before.frames,disturbances:before.disturbances});
    assert.notEqual((await rippleSample()).hash,before.hash,'Pointer motion must visibly disturb the canvas.');
    await page.screenshot({path:path.join(output,'ripples-poster-1440.png'),fullPage:true});
    await page.click('#poster-pause');
    await page.waitForFunction(()=>{const s=window.__posterRipples.snapshot();return s.paused&&!s.running;});
    const frozen=await rippleSample();
    await page.mouse.move(bounds.x+bounds.width*.3,bounds.y+bounds.height*.3,{steps:4});
    await wait(140);
    const after=await rippleSample();
    assert.equal(after.frames,frozen.frames);assert.equal(after.hash,frozen.hash);assert.equal(after.disturbances,frozen.disturbances);
    await page.click('#poster-pause');
    await page.waitForFunction(frames=>window.__posterRipples.snapshot().frames>frames,{},frozen.frames);
    await page.click('#poster-enter');
    await page.waitForSelector('#entry-dialog[open]',{visible:true});
    assert.equal((await rippleSample()).active,false);assert.equal((await rippleSample()).running,false);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>window.__posterRipples.snapshot().active);
    await page.click('#poster-enter');await page.click('#entry-experience');
    await page.waitForFunction(()=>location.pathname==='/explore');
    const offscreen=await rippleSample();
    assert.equal(offscreen.active,false);assert.equal(offscreen.running,false);
    await wait(120);assert.equal((await rippleSample()).frames,offscreen.frames);
  });
  await step('unauthenticated API rejects access before invoking analysis', async () => {
    assert.equal((await fetch(origin + '/api/maps')).status, 401);
    assert.equal((await fetch(origin + '/api/analyze', {method: 'POST', headers: {'Content-Type': 'application/json', Origin: origin}, body: JSON.stringify({query: question})})).status, 401);
    assert.equal(calls.length, 0);
  });
  await step('registration validates bad input and creates a real session', async () => {
    await auth(page, '注册', 'ab', 'short');
    assert.equal(new URL(page.url()).pathname, '/login');
    assert.ok(await page.evaluate(() => !!document.querySelector('#auth-username:invalid, #auth-password:invalid') || !!document.querySelector('[role="alert"]')?.textContent.trim()), 'Invalid registration must be explained.');
    await fill(page, '#auth-username', usernameA); await fill(page, '#auth-password', password); await page.click('#auth-submit');
    await atHome();
    assert.equal((await api(page, '/api/auth/me')).status, 200);
  });
  await step('duplicate registration and wrong password are rejected', async () => {
    await logout();
    const duplicate = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/register' && response.request().method() === 'POST');
    await auth(page, '注册', usernameA);
    assert.equal((await duplicate).status(), 409);
    await page.waitForFunction(() => !!document.querySelector('#auth-feedback')?.textContent.trim());
    assert.equal(new URL(page.url()).pathname, '/login');
    const wrongPassword = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/login' && response.request().method() === 'POST');
    await auth(page, '登录', usernameA, 'incorrect-password-42');
    assert.equal((await wrongPassword).status(), 401);
    await page.waitForFunction(() => !!document.querySelector('#auth-feedback')?.textContent.trim());
    assert.equal(new URL(page.url()).pathname, '/login');
    await auth(page, '登录', usernameA); await atHome();
  });
  await step('Matter homepage has real moving bodies and a working pause', async () => {
    const initial = await physicsSnapshot(); assert.ok(initial.ready && initial.bodyCount >= 4);
    if (!initial.paused) await page.click('#physics-pause');
    assert.equal((await physicsSnapshot()).paused, true);
    const paused = await physicsSnapshot(); await wait(160);
    assert.deepEqual((await physicsSnapshot()).bodies, paused.bodies, 'Paused objects must stay still.');
    await page.click('#physics-pause'); await page.click('#physics-nudge');
    const before = await physicsSnapshot(); await wait(250); const after = await physicsSnapshot();
    assert.equal(after.paused, false);
    assert.notDeepEqual(after.snapshot || after.bodies, before.snapshot || before.bodies, 'The engine must respond visibly to a nudge.');
    await noOverflow(page, 1440, 'desktop home');
    await page.screenshot({path: path.join(output, 'product-flow-home-1440.png'), fullPage: true});
  });
  await step('home water keeps forms usable and shares the physical motion controls', async () => {
    await page.waitForFunction(()=>window.__homeRipples?.snapshot().active);
    await fill(page,'#home-question','水波不会挡住输入。');
    assert.equal(await page.$eval('#home-question',element=>element.value),'水波不会挡住输入。');
    const before=await rippleSample(page,'home');
    const bounds=await page.$eval('#home-page',element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width};});
    await page.mouse.move(bounds.x+bounds.width*.45,Math.max(180,bounds.y+270));
    await page.mouse.move(bounds.x+bounds.width*.55,Math.max(220,bounds.y+350),{steps:10});
    await page.waitForFunction(count=>window.__homeRipples.snapshot().disturbances>count,{},before.disturbances);
    assert.notEqual((await rippleSample(page,'home')).hash,before.hash);
    await page.click('#physics-pause');
    await page.waitForFunction(()=>{const s=window.__homeRipples.snapshot();return s.paused&&!s.running;});
    const frozen=await rippleSample(page,'home');await wait(140);
    assert.equal((await rippleSample(page,'home')).frames,frozen.frames);
    assert.equal((await rippleSample(page,'home')).hash,frozen.hash);
    await page.click('#physics-nudge');
    await page.waitForFunction(({frames,disturbances})=>{const s=window.__homeRipples.snapshot();return !s.paused&&s.frames>frames&&s.disturbances>disturbances;},{},{frames:frozen.frames,disturbances:frozen.disturbances});
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:path.join(output,'ripples-home-1440.png'),fullPage:true});
    await fill(page,'#home-question','');
  });
  await step('physical objects support pointer drag and keyboard entry', async () => {
    const selector = '#physics-stage [data-physics-id], #physics-stage [data-body-id], #physics-stage .knowledge-object, #physics-stage .physics-object';
    const object = await page.$(selector); assert.ok(object, 'Physical objects need an observable interactive element.');
    const before = await object.boundingBox(); assert.ok(before && before.width && before.height);
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down(); await page.mouse.move(before.x + before.width / 2 + 70, before.y + before.height / 2 + 35, {steps: 12}); await wait(120); await page.mouse.up();
    const after = await object.boundingBox(); assert.ok(Math.hypot(after.x - before.x, after.y - before.y) > 8, 'Dragging must move a physical object.');
    await object.focus();
    const accessible = await object.evaluate(element => element.tagName === 'BUTTON' || element.getAttribute('role') === 'button' || element.tabIndex >= 0);
    assert.ok(accessible, 'A keyboard entry must be focusable.');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.pathname !== '/home' || document.querySelector('#home-question')?.value.trim());
    if (new URL(page.url()).pathname !== '/home') await page.goto(origin + '/home', {waitUntil: 'networkidle0'});
    await atHome();
  });
  await step('a question produces four sourced viewpoints and is automatically archived', async () => {
    await fill(page, '#home-question', question);
    await page.$eval('.home-context', details => { details.open = true; });
    await fill(page, '#home-context', context);
    await page.$eval('#home-search-form', form => form.requestSubmit());
    await page.waitForFunction(() => location.pathname === '/explore');
    assert.equal((await rippleSample(page,'home')).active,false);
    assert.equal((await rippleSample(page,'home')).running,false);
    await page.waitForFunction(() => document.querySelectorAll('.map-node').length === 4);
    assert.deepEqual(calls.at(-1), {query: question, context});
    const list = records(await api(page, '/api/maps'));
    const record = list.find(entry => entry.query === question || entry.title === question || entry.map?.query === question);
    assert.ok(record, 'Analysis must write a real account-owned archive.'); recordId = record.id;
    await page.click('.map-node');
    await page.waitForFunction(() => document.querySelector('#detail-dialog')?.open && document.querySelector('#portal-wipe')?.hidden);
    const source = await page.$eval('#detail-content .source-link', element => ({href: element.href, target: element.target, rel: element.rel}));
    assert.equal(source.href, fixture.sources[0].url); assert.equal(source.target, '_blank'); assert.match(source.rel, /noopener/);
    const popupReady = new Promise(resolve => page.once('popup', resolve));
    await page.click('#detail-content .source-link');
    const popup = await Promise.race([popupReady, wait(5000).then(() => {throw new Error('Original source link did not open a new page.');})]);
    await popup.waitForFunction(url => location.href === url, {}, source.href).catch(() => {});
    assert.equal(popup.url(), source.href); await popup.close();
    await page.keyboard.press('Escape');
  });
  await step('favorite and library survive a browser reload', async () => {
    const mutation = page.waitForResponse(response => response.url().startsWith(origin + '/api/maps/') && response.request().method() === 'PATCH');
    await page.click('#save');
    assert.equal((await mutation).status(), 200);
    await page.goto(origin + '/library', {waitUntil: 'networkidle0'});
    await page.waitForSelector('#library-list .library-record', {visible: true});
    assert.match(await page.$eval('#library-list', element => element.textContent), new RegExp(question));
    await page.reload({waitUntil: 'networkidle0'});
    const record = records(await api(page, '/api/maps')).find(entry => entry.id === recordId);
    assert.equal(record.saved, true);
    await clickButton(page, '我的收藏');
    // A client-side route starts a new list request after the click.
    await page.waitForSelector('#library-list .library-record', {visible: true});
    assert.match(await page.$eval('#library-list', element => element.textContent), new RegExp(question));
  });
  await step('logout rejects access and a new login restores the archive', async () => {
    await logout();
    assert.equal((await api(page, '/api/maps')).status, 401);
    await auth(page, '登录', usernameA); await atHome();
    const list = records(await api(page, '/api/maps'));
    assert.ok(list.some(entry => entry.id === recordId));
  });
  await step('archive search preserves ownership and can be cleared', async () => {
    await page.goto(origin+'/library',{waitUntil:'networkidle0'});
    await fill(page,'#library-search','不会匹配任何资料');
    await page.waitForFunction(()=>document.querySelector('#library-list').textContent.includes('没有找到相符'));
    await fill(page,'#library-search','毕业后');
    await page.waitForFunction(query=>document.querySelector('#library-list').textContent.includes(query),{},question);
    await fill(page,'#library-search','');
    await page.waitForFunction(()=>!new URL(location.href).searchParams.has('q'));
    await page.waitForFunction(()=>document.querySelector('#library-list').textContent.includes('毕业后'));
  });
  await step('another user cannot list or read the first user archive', async () => {
    const isolated = await browser.createBrowserContext(); const second = await isolated.newPage();
    await preparePage(second);
    await auth(second, '注册', usernameB); await atHome(second);
    assert.deepEqual(records(await api(second, '/api/maps')), []);
    assert.ok([403, 404].includes((await api(second, '/api/maps/' + recordId)).status));
    await second.goto(origin + '/library', {waitUntil: 'networkidle0'});
    await second.waitForSelector('#library-list .library-empty h2', {visible: true});
    assert.ok(!(await second.$eval('#library-list', element => element.textContent)).includes(question));
    await isolated.close();
  });
  await step('desktop and phone routes do not overflow horizontally', async () => {
    for (const width of [1440, 390]) {
      await page.setViewport({width, height: 1000});
      for (const route of ['/home', '/library', '/explore?id=' + encodeURIComponent(recordId)]) {
        await page.goto(origin + route, {waitUntil: 'domcontentloaded'});
        await page.waitForFunction(() => document.documentElement.dataset.productReady === 'true');
        if (route.startsWith('/explore')) await page.waitForFunction(title => document.querySelector('#topic-title').textContent === title, {}, question);
        else assert.equal(await page.$('#scene-host canvas'), null, 'Account routes must not allocate the map WebGL scene.');
        await noOverflow(page, width, route + ' at ' + width);
      }
      if (width === 390) await page.screenshot({path: path.join(output, 'product-flow-explore-390.png'), fullPage: true});
    }
  });
  await step('reduced motion starts physics paused', async () => {
    const reduced = await browser.newPage(); await preparePage(reduced);
    await reduced.emulateMediaFeatures([{name: 'prefers-reduced-motion', value: 'reduce'}]);
    await reduced.goto(origin + '/home', {waitUntil: 'networkidle0'}); await atHome(reduced);
    assert.equal(await reduced.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    assert.equal((await physicsSnapshot(reduced)).paused, true);
    const water=await rippleSample(reduced,'home');assert.equal(water.reducedMotion,true);assert.equal(water.running,false);
    await reduced.close();
  });
  await step('archive delete removes the account record', async () => {
    await page.goto(origin + '/library', {waitUntil: 'networkidle0'});
    await page.waitForSelector('#library-list .library-record', {visible: true});
    await clickButton(page, '删除', '#library-list');
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.getBoundingClientRect().width && button.textContent.includes('确认删除')));
    await clickButton(page, '确认删除');
    await page.waitForSelector('#library-list .library-empty h2', {visible: true});
    assert.ok(!records(await api(page, '/api/maps')).some(entry => entry.id === recordId));
  });
  await step('profile, password, export and account deletion work through the real API', async () => {
    await page.setViewport({width:1440,height:1000});
    await page.click('#account-settings');await page.waitForSelector('#account-dialog[open]',{visible:true});
    await fill(page,'#profile-name','知识探索者');
    await page.$eval('#profile-form',form=>form.requestSubmit());
    await page.waitForFunction(()=>document.querySelector('#profile-feedback').textContent.includes('已保存'));
    assert.equal(await page.$eval('#account-name',e=>e.textContent),'知识探索者');
    const cdp=await page.createCDPSession();await cdp.send('Browser.setDownloadBehavior',{behavior:'deny'});
    const exportResponse=page.waitForResponse(r=>r.url().endsWith('/api/account/export'));
    await page.click('#account-export');assert.equal((await exportResponse).status(),200);
    await page.waitForFunction(()=>document.querySelector('#account-data-feedback').textContent.includes('已导出'));
    const newPassword='updated-private-password-2026';
    await fill(page,'#account-current-password',password);await fill(page,'#account-new-password',newPassword);
    await page.$eval('#password-form',form=>form.requestSubmit());
    await page.waitForFunction(()=>document.querySelector('#password-feedback').textContent.includes('已更新'));
    await page.setViewport({width:390,height:844});await noOverflow(page,390,'account settings');
    assert.ok(await page.$eval('#account-dialog',e=>e.clientHeight<=innerHeight));
    await page.screenshot({path:path.join(output,'account-settings-390.png'),fullPage:true});
    await page.keyboard.press('Escape');await logout();await auth(page,'登录',usernameA,newPassword);await atHome();
    await page.click('#account-settings');await page.$eval('#account-delete-section',e=>{e.open=true;});
    await fill(page,'#account-delete-password',newPassword);await page.click('#account-delete-confirm');
    await page.$eval('#account-delete-form',form=>form.requestSubmit());
    await page.waitForFunction(()=>location.pathname==='/login'&&!document.querySelector('#account-dialog').open);
    assert.equal((await api(page,'/api/maps')).status,401);
    assert.equal((await api(page,'/api/auth/me')).body.user,null);
  });
  await step('no application runtime errors or real upstream calls', async () => {
    assert.deepEqual(runtimeErrors, []);
    assert.deepEqual(blockedUpstreamRequests, []);
    assert.deepEqual(blockedBrowserRequests, []);
  });
} catch {
  process.exitCode = 1;
} finally {
  console.log('SUMMARY ' + JSON.stringify({passed: results.filter(result => result.passed).length, results, mockedAnalysisCalls: calls.length, realUpstreamCalls: blockedUpstreamRequests.length + blockedBrowserRequests.length, runtimeErrors}));
  await browser.close();
  await product.close();
  globalThis.fetch = originalFetch;
  const resolved = path.resolve(temporary), parent = path.resolve(tmpdir());
  assert.ok(path.dirname(resolved) === parent && path.basename(resolved).startsWith('zhijian-product-flow-'), 'Refusing unexpected temporary cleanup path.');
  await rm(resolved, {recursive: true, force: true});
}
