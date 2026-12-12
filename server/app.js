'use strict';

const express = require('express');
const { PUBLIC_DIR } = require('./config/constants');
const { createApiRouter } = require('./routes/api');
const { notFound, errorHandler } = require('./middleware/errors');

/**
 * 创建 Express 应用：JSON 解析 → /api 路由 → 静态资源 → 404 → 统一错误处理
 * @param {Object} deps 路由依赖（configStore / logStore / bus / manager / meta）
 * @returns {express.Express}
 */
function createApp(deps) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  app.use('/api', createApiRouter(deps));
  app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: 0 }));
  app.use(notFound);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
