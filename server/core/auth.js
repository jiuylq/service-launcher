'use strict';

const crypto = require('crypto');
const { AUTH } = require('../config/constants');

/** 允许免令牌访问的 Host（配合回环地址判断，同时用于防御 DNS 重绑定） */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 定长比较，避免通过响应时间差异推测令牌 */
function safeEqual(a, b) {
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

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

/**
 * 访问控制：config.json 的 auth.token 非空时启用
 * - 本机访问（回环地址 + 本机 Host）免令牌
 * - 其他访问需要携带令牌：登录后的 Cookie，或请求头 Authorization: Bearer <token>
 * @param {import('./config-store')} configStore 配置存储
 */
function createAuth(configStore) {
  let failures = 0; // 连续登录失败次数
  let lockedUntil = 0; // 锁定截止时间

  /** @returns {string} 已配置的令牌；空字符串表示未启用 */
  function token() {
    return configStore.get().auth.token;
  }

  /** Cookie 中保存的是令牌的哈希值，不直接保存令牌明文 */
  function cookieHash(value) {
    return sha256('sl-cookie:' + value);
  }

  function isEnabled() {
    return token() !== '';
  }

  /** 是否为本机访问：请求来自回环地址，且 Host 是本机地址 */
  function isLocalRequest(req) {
    if (!isLoopback(req.socket && req.socket.remoteAddress)) return false;
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    return LOCAL_HOSTS.has(host);
  }

  function isAuthorized(req, expected) {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ') && safeEqual(sha256(header.slice(7)), sha256(expected))) return true;
    const cookie = parseCookies(req.headers.cookie)[AUTH.COOKIE_NAME];
    if (!cookie || !/^[0-9a-f]+$/i.test(cookie)) return false;
    const given = Buffer.from(cookie, 'hex');
    return safeEqual(given, cookieHash(expected));
  }

  /**
   * 校验登录令牌；连续失败多次后暂时锁定
   * @param {*} value 提交的令牌
   * @returns {Promise<{ok: boolean, enabled: boolean}>}
   */
  async function login(value) {
    const expected = token();
    if (!expected) return { ok: true, enabled: false }; // 未启用令牌时无需登录
    if (Date.now() < lockedUntil) return { ok: false, enabled: true, locked: true };

    const ok = typeof value === 'string' && safeEqual(sha256(value), sha256(expected));
    if (!ok) {
      failures += 1;
      if (failures >= AUTH.MAX_FAILURES) lockedUntil = Date.now() + AUTH.LOCK_MS;
      await sleep(AUTH.FAILURE_DELAY);
    } else {
      failures = 0;
    }
    return { ok, enabled: true };
  }

  /** @returns {string} 登录成功后下发的 Set-Cookie 值 */
  function cookie(value) {
    const attrs = `Path=/; Max-Age=${AUTH.COOKIE_MAX_AGE}; HttpOnly; SameSite=Strict`;
    return `${AUTH.COOKIE_NAME}=${cookieHash(value).toString('hex')}; ${attrs}`;
  }

  /** API 访问控制中间件 */
  function middleware(req, res, next) {
    const expected = token();
    if (!expected) return next(); // 未启用访问令牌

    // 已启用令牌时拒绝跨站请求：带 Origin 的请求必须与当前 Host 同源
    const origin = req.headers.origin;
    if (origin) {
      let sameOrigin = false;
      try {
        sameOrigin = new URL(origin).host === req.headers.host;
      } catch (e) {
        sameOrigin = false;
      }
      if (!sameOrigin) {
        res.status(403).json({ error: '已拒绝跨站请求', code: 'forbidden' });
        return;
      }
    }

    if (isLocalRequest(req) || isAuthorized(req, expected)) return next();
    res.status(401).json({ error: '需要访问令牌', code: 'unauthorized' });
  }

  return { middleware, login, cookie, isEnabled };
}

module.exports = { createAuth };
