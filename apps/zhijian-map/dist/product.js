import {createKnowledgeDesk} from './product-physics.js';
import {initAccount} from './account.js';
import {createRippleSurface} from './ripples.js';

const $ = selector => document.querySelector(selector);
const node = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};
export const productState = {user: null, csrfToken: '', currentRecord: null, page: 'loading', stats: {total: 0, saved: 0}};
let bridge, physics, posterPhysics, authMode = 'login', libraryScope = 'all', nextCursor = null, listBusy = false, routeVersion = 0;
let records = [], listController, libraryQuery = '', searchTimer;
let entryOpener;
let posterRipples, homeRipples;

function syncRippleMotion() {
  posterRipples?.setPaused(!!posterPhysics?.snapshot().paused);
  homeRipples?.setPaused(!!physics?.snapshot().paused);
  posterRipples?.setActive(productState.page === 'login' && !$('#entry-dialog').open);
  homeRipples?.setActive(productState.page === 'home');
}

function openEntry(opener = $('#poster-enter')) {
  const dialog = $('#entry-dialog');
  if (productState.page !== 'login' || dialog.open) return;
  entryOpener = opener instanceof HTMLElement && opener.matches('button,a') ? opener : $('#poster-enter');
  posterPhysics?.setActive(false);
  dialog.showModal();
  syncRippleMotion();
  requestAnimationFrame(() => $('#entry-login').focus());
}

export async function productRequest(path, {method = 'GET', body, signal} = {}) {
  const headers = {Accept: 'application/json'};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!['GET', 'HEAD'].includes(method) && productState.csrfToken) headers['X-CSRF-Token'] = productState.csrfToken;
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', abort, {once: true});
  const timer = setTimeout(abort, path === '/api/analyze' ? 85000 : 15000);
  let response;
  try {
    response = await fetch(path, {method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, cache: 'no-store'});
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(controller.signal.aborted ? '服务响应较慢，请稍后重试。' : '连接暂时中断，请检查网络后重试。');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
  let payload = null;
  if (response.status !== 204) {
    try { payload = await response.json(); }
    catch { throw new Error('服务返回了无法读取的数据，请稍后重试。'); }
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || (response.status === 429 ? '操作较频繁，请稍后再试。' : '这次操作未能完成，请稍后重试。'));
    error.status = response.status;
    error.requestId = payload?.requestId;
    error.retryable = payload?.error?.retryable !== false;
    if (response.status === 401 && !path.includes('/auth/login') && !path.includes('/auth/register')) {
      clearSession();
      routeTo('/login', {replace: true});
      openEntry();
      if ($('#auth-feedback')) $('#auth-feedback').textContent = '登录已失效，请重新登录后继续。';
    }
    if (response.status === 403) error.message += ' 请刷新页面后重试。';
    throw error;
  }
  return payload;
}

export function updateProductRecord(record) {
  productState.currentRecord = record || null;
  document.dispatchEvent(new CustomEvent('product:record', {detail: productState.currentRecord}));
}
export function markRecordsChanged() {
  document.dispatchEvent(new Event('product:records-changed'));
}
function clearSession() {
  bridge?.cancel();
  listController?.abort();
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  productState.user = null;
  productState.csrfToken = '';
  productState.stats = {total: 0, saved: 0};
  records = [];
  updateProductRecord(null);
  bridge?.resetToExample();
  updateAccount();
}
function updateAccount() {
  const user = productState.user;
  $('#account-area').hidden = !user;
  $('#account-login').hidden = !!user;
  $('#account-name').textContent = user?.displayName || user?.username || '';
  $('#account-avatar').textContent = (user?.displayName || user?.username || '知').slice(0, 1);
  $('#home-greeting').textContent = user ? `${user.displayName || user.username}，今天想弄清什么？` : '今天，想弄清什么？';
}
function showPage(page) {
  if (page !== 'library') clearTimeout(searchTimer);
  productState.page = page;
  for (const element of document.querySelectorAll('[data-product-page]')) element.hidden = element.dataset.productPage !== page;
  document.body.dataset.page = page;
  const main = document.querySelector(`[data-product-page="${page}"]`);
  if (main) { main.tabIndex = -1; document.querySelector('.skip').href = '#' + main.id; }
  $('#app-loading').hidden = true;
  $('#product-feedback').textContent = '';
  for (const link of document.querySelectorAll('[data-nav-page]')) {
    const active = link.dataset.navPage === page;
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  physics?.setActive(page === 'home');
  if (page !== 'login' && $('#entry-dialog').open) $('#entry-dialog').close();
  posterPhysics?.setActive(page === 'login' && !$('#entry-dialog').open);
  syncRippleMotion();
  document.dispatchEvent(new CustomEvent('product:route', {detail: {page}}));
  if (page === 'home') requestAnimationFrame(() => physics?.resize());
  if (page === 'explore') requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}
export function routeTo(path, {replace = false} = {}) {
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', url.pathname + url.search + url.hash);
  resolveRoute();
}
async function resolveRoute() {
  const version = ++routeVersion;
  const url = new URL(location.href);
  let page = url.pathname.replace(/^\/+|\/+$/g, '') || (productState.user ? 'home' : 'login');
  if (!['home', 'explore', 'library', 'login'].includes(page)) page = productState.user ? 'home' : 'login';
  if (!productState.user && !(page === 'explore' && url.searchParams.get('example') === '1') && page !== 'login') {
    history.replaceState(null, '', '/login');
    page = 'login';
  }
  if (productState.user && page === 'login') {
    history.replaceState(null, '', '/home');
    page = 'home';
  }
  showPage(page);
  window.scrollTo({top: 0, behavior: 'instant'});
  if (page === 'home') loadRecent();
  if (page === 'library') {
    libraryScope = url.searchParams.get('saved') === '1' ? 'saved' : 'all';
    libraryQuery = url.searchParams.get('q') || '';
    $('#library-search').value = libraryQuery;
    for (const b of document.querySelectorAll('[data-library-scope]')) b.setAttribute('aria-pressed', String(b.dataset.libraryScope === libraryScope));
    loadLibrary();
  }
  if (page === 'explore') {
    if (url.searchParams.get('example') === '1') bridge.resetToExample();
    const id = url.searchParams.get('id');
    if (id && productState.user && productState.currentRecord?.id !== id) {
      $('#product-feedback').textContent = '正在打开已保存的地图…';
      try {
        const result = await productRequest('/api/maps/' + encodeURIComponent(id));
        if (version !== routeVersion) return;
        bridge.openMap(result.map, result.record);
        $('#product-feedback').textContent = '已从账号档案中打开。';
      } catch (error) {
        if (version !== routeVersion) return;
        $('#product-feedback').textContent = error.message;
      }
    }
  }
}
function setAuthMode(mode) {
  if ($('#auth-form').dataset.busy) return;
  authMode = mode;
  const registering = mode === 'register';
  for (const button of document.querySelectorAll('[data-auth-mode]')) {
    const selected = button.dataset.authMode === mode;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }
  $('#display-name-field').hidden = !registering;
  $('#auth-display-name').required = registering;
  $('#auth-password').autocomplete = registering ? 'new-password' : 'current-password';
  $('#auth-submit').textContent = registering ? '创建账号，开始探索' : '登录，回到思考现场';
  $('#auth-heading').textContent = registering ? '为你的思考，留一个位置。' : '欢迎回到，思考现场。';
  $('#auth-feedback').textContent = '';
  $('#auth-password').value = '';
  $('#auth-password').type = 'password';
  $('#password-toggle').textContent = '显示';
  $('#password-toggle').setAttribute('aria-pressed', 'false');
}
function formError(message, field) {
  $('#auth-feedback').textContent = message;
  if (field) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }
}
async function submitAuth(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (form.dataset.busy) return;
  for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
  const username = $('#auth-username').value.trim();
  const displayName = $('#auth-display-name').value.trim();
  const password = $('#auth-password').value;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,31}$/.test(username)) return formError('用户名需以字母或数字开头，共 3–32 位。', $('#auth-username'));
  if (authMode === 'register' && (!displayName || Array.from(displayName).length > 40)) return formError('请填写 1–40 字的称呼。', $('#auth-display-name'));
  if (Array.from(password).length < 12 || Array.from(password).length > 128) return formError('密码需为 12–128 个字符。空格会按原样保留。', $('#auth-password'));
  const button = $('#auth-submit');
  form.dataset.busy = 'true';
  form.setAttribute('aria-busy', 'true');
  button.disabled = true;
  $('#auth-feedback').textContent = authMode === 'register' ? '正在安全创建账号…' : '正在验证账号…';
  try {
    const result = await productRequest('/api/auth/' + authMode, {method: 'POST', body: {username, password, ...(authMode === 'register' ? {displayName} : {})}});
    if (!result?.user || !result.csrfToken) throw new Error('登录响应不完整，请重新尝试。');
    productState.user = result.user;
    productState.csrfToken = result.csrfToken;
    $('#auth-password').value = '';
    updateAccount();
    routeTo('/home', {replace: true});
    bridge.notify(authMode === 'register' ? '账号已创建，欢迎来到知识编辑部。' : '登录成功，接着上次的思考。');
  } catch (error) {
    formError(error.message, error.status === 409 ? $('#auth-username') : null);
  } finally {
    delete form.dataset.busy;
    form.setAttribute('aria-busy', 'false');
    button.disabled = false;
  }
}
function dateLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未记录' : date.toLocaleDateString('zh-CN', {month: 'long', day: 'numeric'});
}
function stats(result) {
  if (result?.stats) productState.stats = result.stats;
  $('#stat-total').textContent = String(productState.stats.total || 0);
  $('#stat-saved').textContent = String(productState.stats.saved || 0);
  $('#library-total').textContent = `${productState.stats.total || 0} 份档案 / ${productState.stats.saved || 0} 份收藏`;
}
async function openRecord(record, button) {
  const userId = productState.user?.id;
  if (button) button.disabled = true;
  try {
    const result = await productRequest('/api/maps/' + encodeURIComponent(record.id));
    if (!userId || productState.user?.id !== userId) return;
    bridge.cancel();
    bridge.openMap(result.map, result.record);
    routeTo('/explore?id=' + encodeURIComponent(record.id));
  } catch (error) { bridge.notify(error.message); }
  finally { if (button) button.disabled = false; }
}
function recentCard(record) {
  const button = node('button', 'recent-record');
  button.type = 'button';
  const text = node('span');
  text.append(node('small', '', `${record.category || '一次探索'} / ${dateLabel(record.createdAt)}`), node('strong', '', record.title || record.query || '未命名地图'));
  button.append(text, node('span', 'record-open-label', '打开地图'));
  button.onclick = () => openRecord(record, button);
  return button;
}
async function loadRecent() {
  if (!productState.user) return;
  const userId = productState.user.id;
  const box = $('#recent-records');
  box.replaceChildren(node('p', 'muted', '正在读取你的档案…'));
  try {
    const result = await productRequest('/api/maps?scope=all&limit=3');
    if (productState.user?.id !== userId) return;
    stats(result);
    box.replaceChildren();
    const items = Array.isArray(result.items) ? result.items : [];
    if (!items.length) box.append(node('p', 'desk-empty', '第一张地图还在等一个好问题。写下你的疑惑，分析完成后会自动存入账号档案。'));
    else for (const record of items) box.append(recentCard(record));
  } catch (error) { if (productState.user?.id === userId) box.replaceChildren(node('p', 'desk-empty', error.message)); }
}
function libraryCard(record) {
  const card = node('article', 'library-record');
  card.dataset.recordId = record.id;
  const meta = node('div', 'record-meta');
  meta.append(node('span', '', record.category || '知识探索'), node('time', '', dateLabel(record.createdAt)));
  card.append(meta, node('h2', '', record.title || record.query || '未命名地图'), node('p', 'record-query', record.query || '已保存的观点地图'));
  const bottom = node('div', 'record-bottom');
  bottom.append(node('span', 'record-mode', record.analysisMode === 'sources-only' ? '原始材料整理' : '有依据的观点地图'));
  const actions = node('div', 'record-actions');
  const open = node('button', 'text-button', '打开地图');
  open.onclick = () => openRecord(record, open);
  const save = node('button', 'text-button', record.saved ? '取消收藏' : '收藏');
  save.setAttribute('aria-pressed', String(!!record.saved));
  save.onclick = async () => {
    save.disabled = true;
    try {
      const result = await productRequest('/api/maps/' + encodeURIComponent(record.id), {method: 'PATCH', body: {saved: !record.saved}});
      if (!result?.record) throw new Error('未能确认收藏状态，请刷新重试。');
      Object.assign(record, result.record);
      if (productState.currentRecord?.id === record.id) updateProductRecord(record);
      markRecordsChanged();
      bridge.notify(record.saved ? '已收藏到你的账号。' : '已取消收藏。');
      loadLibrary();
    } catch (error) { bridge.notify(error.message); save.disabled = false; }
  };
  const remove = node('button', 'text-button record-delete', '删除');
  remove.setAttribute('aria-label', '删除档案：' + (record.title || record.query));
  remove.onclick = () => confirmDelete(record);
  actions.append(open, save, remove);
  bottom.append(actions);
  card.append(bottom);
  return card;
}
function confirmDelete(record) {
  const dialog = $('#delete-record-dialog');
  $('#delete-record-name').textContent = record.title || record.query || '这张地图';
  $('#delete-record-feedback').textContent = '';
  $('#delete-record-confirm').onclick = async () => {
    const button = $('#delete-record-confirm');
    button.disabled = true;
    try {
      await productRequest('/api/maps/' + encodeURIComponent(record.id), {method: 'DELETE'});
      if (productState.currentRecord?.id === record.id) updateProductRecord(null);
      dialog.close();
      bridge.notify('档案已从你的账号中删除。');
      markRecordsChanged();
      loadLibrary();
    } catch (error) { $('#delete-record-feedback').textContent = error.message; }
    finally { button.disabled = false; }
  };
  dialog.showModal();
}
async function loadLibrary({append = false} = {}) {
  if (!productState.user) return;
  const userId = productState.user.id;
  listController?.abort();
  listController = new AbortController();
  const controller = listController;
  listBusy = true;
  $('#library-more').disabled = true;
  const box = $('#library-list');
  if (!append) {
    records = [];
    nextCursor = null;
    box.replaceChildren(node('p', 'library-empty', '正在读取账号档案…'));
  }
  $('#library-feedback').textContent = '';
  try {
    const params = new URLSearchParams({scope: libraryScope, limit: '12'});
    if (libraryQuery) params.set('q', libraryQuery);
    if (append && nextCursor) params.set('cursor', nextCursor);
    const result = await productRequest('/api/maps?' + params, {signal: controller.signal});
    if (controller !== listController || productState.user?.id !== userId) return;
    records = append ? [...records, ...(result.items || [])] : (result.items || []);
    nextCursor = result.nextCursor || null;
    stats(result);
    if (libraryQuery) $('#library-total').textContent = `找到 ${result.matches ?? result.items.length} 份档案`;
    box.replaceChildren();
    if (!records.length) {
      const empty = node('div', 'library-empty');
      empty.append(node('span', 'empty-symbol', '∅'), node('h2', '', libraryQuery ? '没有找到相符的档案。' : libraryScope === 'saved' ? '把值得回看的观点，留在这里。' : '你的第一份档案，从一个问题开始。'), node('p', '', libraryQuery ? '试试问题中的其他关键词，或清空搜索继续浏览。' : libraryScope === 'saved' ? '在地图里点击“收藏”，就能在这里再次找到它。' : '分析完成后，地图与依据会自动保存到你的账号。'));
      const action = node('button', 'primary', '写下一个问题');
      action.onclick = () => routeTo('/home');
      empty.append(action);
      box.append(empty);
    } else for (const record of records) box.append(libraryCard(record));
    $('#library-more').hidden = !nextCursor;
  } catch (error) {
    if (error.name !== 'AbortError') {
      if (!append) box.replaceChildren();
      $('#library-feedback').textContent = error.message;
    }
  } finally {
    if (controller === listController) {
      listBusy = false;
      $('#library-more').disabled = false;
    }
  }
}
export async function initProduct(callbacks) {
  bridge = callbacks;
  initAccount({state: productState, request: productRequest,
    onUpdate: result => { productState.user = result.user; if (result.csrfToken) productState.csrfToken = result.csrfToken; updateAccount(); },
    onDeleted: () => { clearSession(); routeTo('/login', {replace: true}); bridge.notify('账号及个人档案已删除。'); }
  });
  physics = createKnowledgeDesk($('#physics-stage'), {onChoose: question => {
    $('#home-question').value = question;
    $('#home-question').focus();
    $('#home-form-feedback').textContent = '问题已放入输入框，你可以补充自己的处境。';
  }});
  posterPhysics = createKnowledgeDesk($('#poster-stage'), {
    poster: true, snapshotKey: '__posterPhysics',
    statusElement: $('#poster-physics-status'), pauseElement: $('#poster-pause'),
    onChoose: () => openEntry()
  });
  posterRipples = createRippleSurface($('#login-poster'), {debugKey: '__posterRipples'});
  homeRipples = createRippleSurface($('#home-page'), {debugKey: '__homeRipples'});
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', syncRippleMotion);
  $('#poster-enter').onclick = event => openEntry(event.currentTarget);
  $('#poster-nudge').onclick = () => { posterPhysics?.nudge(); syncRippleMotion(); posterRipples?.pulse(); };
  $('#poster-pause').onclick = () => { posterPhysics?.togglePause(); syncRippleMotion(); };
  let posterPointer;
  $('#login-poster').addEventListener('pointerdown', event => {posterPointer = {x: event.clientX, y: event.clientY};});
  $('#login-poster').addEventListener('click', event => {
    if (event.target.closest('button,a,input,select,textarea')) return;
    if (posterPointer && Math.hypot(event.clientX - posterPointer.x, event.clientY - posterPointer.y) > 7) return;
    openEntry();
  });
  $('#entry-close').onclick = () => $('#entry-dialog').close();
  $('#entry-login').onclick = () => $('#auth-username').focus();
  $('#entry-dialog').addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')]
      .filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (!first) return;
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  $('#entry-dialog').addEventListener('close', () => {
    $('#auth-password').value = '';
    posterPhysics?.setActive(productState.page === 'login');
    syncRippleMotion();
    if (productState.page === 'login') requestAnimationFrame(() => (entryOpener?.isConnected ? entryOpener : $('#poster-enter')).focus());
  });
  $('#entry-dialog').addEventListener('click', event => {
    if (event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.currentTarget.close();
  });
  document.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    const link = event.target.closest('a[data-route]');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    bridge.cancel();
    routeTo(link.getAttribute('href'));
  });
  window.addEventListener('popstate', resolveRoute);
  document.querySelectorAll('[data-auth-mode]').forEach(button => button.onclick = () => setAuthMode(button.dataset.authMode));
  $('#auth-tabs').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setAuthMode(authMode === 'login' ? 'register' : 'login');
    $(`[data-auth-mode="${authMode}"]`).focus();
  });
  $('#auth-form').onsubmit = submitAuth;
  $('#password-toggle').onclick = () => {
    const showing = $('#auth-password').type === 'text';
    $('#auth-password').type = showing ? 'password' : 'text';
    $('#password-toggle').textContent = showing ? '显示' : '隐藏';
    $('#password-toggle').setAttribute('aria-pressed', String(!showing));
  };
  $('#logout').onclick = async () => {
    $('#logout').disabled = true;
    try {
      await productRequest('/api/auth/logout', {method: 'POST'});
      bridge.cancel();
      clearSession();
      routeTo('/login', {replace: true});
      bridge.notify('已退出，账号档案会保留。');
    } catch (error) { bridge.notify(error.message); }
    finally { $('#logout').disabled = false; }
  };
  $('#home-search-form').onsubmit = event => {
    event.preventDefault();
    const query = $('#home-question').value.trim(), context = $('#home-context').value.trim();
    if (!query) { $('#home-form-feedback').textContent = '先写下一个你想弄清的问题。'; $('#home-question').focus(); return; }
    if (query.length > 160 || context.length > 800) { $('#home-form-feedback').textContent = '问题最多 160 字，处境最多 800 字。'; return; }
    routeTo('/explore');
    $('#question').value = query;
    $('#context').value = context;
    bridge.analyze({query, context});
  };
  document.querySelectorAll('[data-question-prompt]').forEach(button => button.onclick = () => {
    $('#home-question').value = button.dataset.questionPrompt;
    $('#home-question').focus();
  });
  $('#physics-pause').onclick = () => { physics?.togglePause(); syncRippleMotion(); };
  $('#physics-nudge').onclick = () => { physics?.nudge(); syncRippleMotion(); homeRipples?.pulse(); };
  document.querySelectorAll('[data-library-scope]').forEach(button => button.onclick = () => {
    const saved = button.dataset.libraryScope === 'saved';
    const params = new URLSearchParams(); if (saved) params.set('saved', '1'); if (libraryQuery) params.set('q', libraryQuery);
    routeTo('/library' + (params.size ? '?' + params : ''));
  });
  $('#library-search').oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (productState.page !== 'library') return;
      libraryQuery = $('#library-search').value.trim();
      const params = new URLSearchParams(); if (libraryScope === 'saved') params.set('saved', '1'); if (libraryQuery) params.set('q', libraryQuery);
      history.replaceState(null, '', '/library' + (params.size ? '?' + params : ''));
      loadLibrary();
    }, 250);
  };
  $('#library-more').onclick = () => { if (!listBusy && nextCursor) loadLibrary({append: true}); };
  $('#library-retry').onclick = () => loadLibrary();
  $('#delete-record-cancel').onclick = () => $('#delete-record-dialog').close();
  document.addEventListener('product:records-changed', () => {
    if (productState.page === 'home') loadRecent();
  });
  setAuthMode('login');
  try {
    const result = await productRequest('/api/auth/me');
    if (result?.user && result.csrfToken) {
      productState.user = result.user;
      productState.csrfToken = result.csrfToken;
    }
  } catch (error) {
    $('#auth-feedback').textContent = '暂时无法检查登录状态。你可以稍后重新登录。';
  }
  updateAccount();
  await resolveRoute();
  document.documentElement.dataset.productReady = 'true';
}
