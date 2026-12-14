'use strict';

const express = require('express');
const path = require('path');
const { PUBLIC_DIR } = require('./config/constants');
const { createApiRouter } = require('./routes/api');
const { notFound, errorHandler } = require('./middleware/errors');

/**
 * 创建 Express 应用：JSON 解析 → CORS → /api 路由 → 静态资源 → 404 → 统一错误处理
 * @param {Object} deps 路由依赖（configStore / logStore / bus / manager / auth / cors / meta）
 * @returns {express.Express}
 */
function createApp(deps) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  // CORS 只作用于 /api：静态资源同源访问，不需要跨域
  app.use('/api', deps.cors.middleware, createApiRouter(deps));
  // 接口文档只对本机开放：先挂 /docs（带本机校验），再挂通用静态目录
  app.use('/docs', deps.auth.localOnly, express.static(path.join(PUBLIC_DIR, 'docs'), { index: 'index.html', maxAge: 0 }));
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: 0 }));
  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
