'use strict';

const { isSameOrigin } = require('../utils/origin');

/**
 * 跨域访问控制：只放行 config.json 中 cors.origins 列出的来源
 * - 非浏览器调用不带 Origin 头，不受影响
 * - 同源请求本来不需要跨域头，直接放行
 * - 白名单里写 "*" 表示允许任意来源，此时仍回显实际来源（带凭据时浏览器不接受通配符）
 * @param {import('./config-store')} configStore 配置存储（每次请求读取最新白名单）
 */
function createCors(configStore) {
  const origins = () => configStore.get().cors.origins;
  const isAllowed = (origin) => origins().includes('*') || origins().includes(origin);

  /** @param {import('express').Response} res */
  function setHeaders(res, origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  function middleware(req, res, next) {
    const origin = req.headers.origin;
    if (!origin) return next(); // 非浏览器调用
    if (isSameOrigin(origin, req.headers.host)) return next(); // 页面自己的请求

    if (!isAllowed(origin)) {
      // 直接说明原因，否则调用方在浏览器里只能看到一条 CORS 报错
      res.status(403).json({ error: `来源 ${origin} 不在 CORS 白名单内（config.json 的 cors.origins）`, code: 'origin_not_allowed' });
      return;
    }
    setHeaders(res, origin);
    if (req.method === 'OPTIONS') {
      res.status(204).end(); // 预检请求，不进入业务逻辑
      return;
    }
    next();
  }

  return { middleware, isAllowed };
}

module.exports = { createCors };
