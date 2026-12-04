import {deploymentConfig} from './deployment-config.js';

export function resolveApiBase(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        url.pathname !== '/' || url.hostname === 'invalid' || url.hostname.endsWith('.invalid')) return null;
    return url.origin;
  } catch { return null; }
}

const apiBase = resolveApiBase(deploymentConfig.apiBaseUrl);
export const apiConfigured = Boolean(apiBase);
export const unconfiguredMessage = '分析服务尚未配置，暂不能分析新问题。可以先浏览示例、收藏或导入地图。';

export function apiUrl(path) {
  if (!apiBase) throw new Error(unconfiguredMessage);
  if (!['/api/analyze', '/api/health'].includes(path)) throw new Error('未知的分析接口。');
  return new URL(path, apiBase).href;
}

export function apiFetch(path, options = {}) {
  return fetch(apiUrl(path), {
    ...options,
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer'
  });
}
