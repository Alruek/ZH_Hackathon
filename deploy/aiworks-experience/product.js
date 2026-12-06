import {createKnowledgeDesk} from './product-physics.js';
import {createRippleSurface} from './ripples.js';

const $ = selector => document.querySelector(selector);
export const productState = {user: null, currentRecord: null, page: 'loading', stats: {total: 0, saved: 0}};
let bridge, physics, posterPhysics, homeRipples, posterRipples, entryOpener;
export function updateProductRecord() { productState.currentRecord = null; }
export function markRecordsChanged() {}
export async function productRequest() { throw new Error('当前版本尚未提供账号服务。'); }

function syncMotion() {
  posterRipples?.setPaused(!!posterPhysics?.snapshot().paused);
  homeRipples?.setPaused(!!physics?.snapshot().paused);
  posterPhysics?.setActive(productState.page === 'login' && !$('#entry-dialog').open);
  posterRipples?.setActive(productState.page === 'login' && !$('#entry-dialog').open);
  physics?.setActive(productState.page === 'home');
  homeRipples?.setActive(productState.page === 'home');
}
function openEntry(opener = $('#poster-enter')) {
  if (productState.page !== 'login' || $('#entry-dialog').open) return;
  entryOpener = opener instanceof HTMLElement && opener.matches('button,a') ? opener : $('#poster-enter');
  $('#entry-dialog').showModal();
  syncMotion();
  requestAnimationFrame(() => $('#experience-start').focus());
}
function resolveRoute() {
  const requested = new URL(location.href).searchParams.get('page') || 'welcome';
  const page = requested === 'explore' ? 'explore' : requested === 'home' ? 'home' : 'login';
  productState.page = page;
  for (const element of document.querySelectorAll('[data-product-page]')) element.hidden = element.dataset.productPage !== page;
  document.body.dataset.page = page;
  const main = document.querySelector(`[data-product-page="${page}"]`);
  if (main) { main.tabIndex = -1; $('.skip').href = '#' + main.id; }
  $('#app-loading').hidden = true;
  $('#product-feedback').textContent = '';
  if (page !== 'login' && $('#entry-dialog').open) $('#entry-dialog').close();
  for (const link of document.querySelectorAll('[data-nav-page]')) {
    if (link.dataset.navPage === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  syncMotion();
  document.dispatchEvent(new CustomEvent('product:route', {detail: {page}}));
  window.scrollTo({top: 0, behavior: 'instant'});
  if (page === 'home') requestAnimationFrame(() => physics?.resize());
  if (page === 'explore') requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}
export function routeTo(path, {replace = false} = {}) {
  const requested = new URL(path, location.href);
  if (requested.origin !== location.origin) return;
  const pathPage = requested.pathname.replace(/^\/+|\/+$/g, '');
  const page = requested.searchParams.get('page') || (pathPage === 'home' ? 'home' : pathPage === 'explore' ? 'explore' : 'welcome');
  const destination = new URL(location.href);
  destination.searchParams.set('page', page);
  history[replace ? 'replaceState' : 'pushState'](null, '', destination.pathname + destination.search + destination.hash);
  resolveRoute();
}
function openExample(id) {
  bridge.openExample(id);
  routeTo('/explore');
}
function chooseQuestion(question) {
  const field = $('#home-question');
  if (field.readOnly) { bridge.notify('材料正在整理中，停止等待后可以换一个问题。'); return; }
  field.value = question;
  field.dispatchEvent(new Event('input', {bubbles: true}));
  field.focus({preventScroll: true});
  field.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest'});
  bridge.notify('问题已放入输入框。可补充处境，再点击生成地图。');
}
export async function initProduct(callbacks) {
  bridge = callbacks;
  physics = createKnowledgeDesk($('#physics-stage'), {onChoose: chooseQuestion});
  posterPhysics = createKnowledgeDesk($('#poster-stage'), {
    poster: true, snapshotKey: '__posterPhysics', statusElement: $('#poster-physics-status'), pauseElement: $('#poster-pause'), onChoose: () => openEntry()
  });
  posterRipples = createRippleSurface($('#login-poster'), {debugKey: '__posterRipples'});
  homeRipples = createRippleSurface($('#home-page'), {debugKey: '__homeRipples'});
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', syncMotion);
  $('#poster-enter').onclick = event => openEntry(event.currentTarget);
  $('#poster-nudge').onclick = () => { posterPhysics.nudge(); syncMotion(); posterRipples.pulse(); };
  $('#poster-pause').onclick = () => { posterPhysics.togglePause(); syncMotion(); };
  $('#physics-pause').onclick = () => { physics.togglePause(); syncMotion(); };
  $('#physics-nudge').onclick = () => { physics.nudge(); syncMotion(); homeRipples.pulse(); };
  let pointer;
  $('#login-poster').addEventListener('pointerdown', event => { pointer = {x: event.clientX, y: event.clientY}; });
  $('#login-poster').addEventListener('click', event => {
    if (event.target.closest('button,a,input,select,textarea')) return;
    if (pointer && Math.hypot(event.clientX-pointer.x, event.clientY-pointer.y)>7) return;
    openEntry();
  });
  $('#entry-close').onclick = () => $('#entry-dialog').close();
  $('#experience-start').onclick = () => routeTo('/home');
  $('#experience-material').onclick = () => openExample('learning-sourced-example');
  $('#entry-dialog').addEventListener('close', () => {
    syncMotion();
    if (productState.page === 'login') requestAnimationFrame(() => entryOpener?.focus());
  });
  $('#entry-dialog').addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll('a[href],button,[tabindex]')].filter(element=>!element.disabled&&element.tabIndex>=0&&element.getClientRects().length);
    const first=controls[0],last=controls.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  });
  document.querySelectorAll('[data-open-topic]').forEach(button => button.onclick = () => openExample(button.dataset.openTopic));
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-route]');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault(); routeTo(link.getAttribute('href'));
  });
  window.addEventListener('popstate', resolveRoute);
  resolveRoute();
  document.documentElement.dataset.productReady = 'true';
}
