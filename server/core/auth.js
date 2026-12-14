'use strict';

const { AUTH } = require('../config/constants');
const { digest, sameDigest, cookieDigest } = require('./api-keys');
const { match: matchToken, cookieMaxAge } = require('./tokens');
const { isSameOrigin } = require('../utils/origin');

/** 允许免凭证访问的 Host（配合回环地址判断，同时用于防御 DNS 重绑定） */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 是否为回环地址（兼容 IPv4 映射地址 ::ffff:127.0.0.1） */
function isLoopback(address) {
  const ip = String(address || '').replace(/^::ffff:/i, '');
  return ip === '::1' || ip.startsWith('127.');
}

/** 解析请求头中的 Cookie */
function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    try {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch (e) {
      /* 格式非法的 Cookie 忽略 */
    }
  }
  return cookies;
}

/** @returns {string} Authorization: Bearer 后的凭证；不存在时返回空串 */
function bearerOf(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/**
 * 访问控制：配置了页面令牌（旧配置的 auth.token，或页面创建的令牌）或任意一把启用中的 API Key 时生效
 * - 本机访问（回环地址 + 本机 Host）免凭证
 * - 其他访问需要携带凭证：登录 Cookie（仅同源）、Authorization: Bearer 令牌、或 X-API-Key / Bearer API Key
 * - 跨域来源的限制由 CORS 中间件负责，这里只做身份判断
 * @param {import('./config-store')} configStore 配置存储
 */
function createAuth(configStore) {
  let failures = 0; // 连续登录失败次数
  let lockedUntil = 0; // 锁定截止时间

  const config = () => configStore.get();
  const legacyToken = () => config().auth.token;
  const tokens = () => config().auth.tokens || [];
  const activeKeys = () => (config().apiKeys.keys || []).filter((key) => key.enabled);
  const activeTokens = () => tokens().filter((token) => token.enabled);

  /** @returns {boolean} 是否开启了访问控制（有令牌记录或 Key 记录就算开启，全部吊销也不会自动放开） */
  function isEnabled() {
    return legacyToken() !== '' || tokens().length > 0 || activeKeys().length > 0;
  }

  /** @returns {boolean} 是否为本机访问：请求来自回环地址，且 Host 是本机地址 */
  function isLocalRequest(req) {
    if (!isLoopback(req.socket && req.socket.remoteAddress)) return false;
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    return LOCAL_HOSTS.has(host);
  }

  /**
   * 解析凭证对应的登录信息
   * @param {string} credential 提交的令牌或 API Key
   * @returns {{cookie: string, maxAge: number}|null} 命中时返回 Cookie 值与保留时长（秒）
   */
  function credentialMatch(credential) {
    const expected = legacyToken();
    if (expected !== '' && sameDigest(digest(credential), digest(expected))) {
      return { cookie: cookieDigest(credential).toString('hex'), maxAge: AUTH.COOKIE_MAX_AGE };
    }
    const token = matchToken(credential, activeTokens());
    if (token) return { cookie: token.cookie, maxAge: cookieMaxAge(token) };
    const key = activeKeys().find((item) => sameDigest(digest(credential), Buffer.from(item.hash, 'hex')));
    if (key) return { cookie: key.cookie, maxAge: AUTH.COOKIE_MAX_AGE };
    return null;
  }

  /** Cookie 里保存的是凭证的哈希：旧令牌、页面令牌或 API Key 都算有效（被吊销的立即失效） */
  function validCookie(value) {
    if (!/^[0-9a-f]{64}$/i.test(String(value || ''))) return false;
    const given = Buffer.from(value, 'hex');
    if (legacyToken() !== '' && sameDigest(given, cookieDigest(legacyToken()))) return true;
    return activeTokens().some((token) => sameDigest(given, Buffer.from(token.cookie, 'hex')))
      || activeKeys().some((key) => sameDigest(given, Buffer.from(key.cookie, 'hex')));
  }

  /** API 访问控制中间件 */
  function middleware(req, res, next) {
    if (!isEnabled()) return next(); // 未配置任何凭证
    if (isLocalRequest(req)) return next();

    const headerCredential = String(req.headers['x-api-key'] || '').trim() || bearerOf(req);
    if (headerCredential && credentialMatch(headerCredential)) return next();

    // 登录 Cookie 只接受到同源请求，避免其他站点借用浏览器里的登录态（CSRF）
    const origin = req.headers.origin;
    const sameOrigin = !origin || isSameOrigin(origin, req.headers.host);
    if (sameOrigin && validCookie(parseCookies(req.headers.cookie)[AUTH.COOKIE_NAME])) return next();

    res.status(401).json({ error: '需要访问令牌或 API Key', code: 'unauthorized' });
  }

  /** 仅本机可用的功能（令牌管理、API Key 管理、接口文档） */
  function localOnly(req, res, next) {
    if (isLocalRequest(req)) return next();
    res.status(403).json({ error: '该功能仅限本机访问（127.0.0.1 / localhost）', code: 'local_only' });
  }

  /**
   * 校验登录凭证（令牌或 API Key）；连续失败多次后暂时锁定
   * @param {string} value 提交的凭证
   * @returns {Promise<{ok: boolean, enabled: boolean, locked?: boolean, cookie?: string, maxAge?: number}>} maxAge 为登录态保留秒数
   */
  async function login(value) {
    if (!isEnabled()) return { ok: true, enabled: false };
    if (Date.now() < lockedUntil) return { ok: false, enabled: true, locked: true };

    const hit = credentialMatch(value);
    if (hit) {
      failures = 0;
      return { ok: true, enabled: true, cookie: hit.cookie, maxAge: hit.maxAge };
    }

    failures += 1;
    if (failures >= AUTH.MAX_FAILURES) lockedUntil = Date.now() + AUTH.LOCK_MS;
    await sleep(AUTH.FAILURE_DELAY);
    return { ok: false, enabled: true };
  }

  /**
   * 生成登录成功的 Set-Cookie
   * @param {string} cookieValue 凭证哈希（十六进制）
   * @param {number} [maxAge] 保留秒数，默认 30 天
   * @returns {string}
   */
  function cookie(cookieValue, maxAge = AUTH.COOKIE_MAX_AGE) {
    const attrs = `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict`;
    return `${AUTH.COOKIE_NAME}=${cookieValue}; ${attrs}`;
  }

  return { middleware, localOnly, login, cookie, isEnabled, isLocalRequest };
}

module.exports = { createAuth };
