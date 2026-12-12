'use strict';

const { ApiError } = require('../utils/errors');

/** 未命中的 /api 请求统一返回 JSON 404；其余路径交给静态资源后的 404 文本 */
function notFound(req, res) {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  res.status(404).type('text/plain').send('Not Found');
}

/** 统一错误处理：业务异常按其状态码返回，其余异常记录日志后返回 500 */
function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    return;
  }
  // 请求体不是合法 JSON 等由 body-parser 抛出的 400 类错误
  const status = err && typeof err.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(`[http] ${req.method} ${req.originalUrl} 处理失败:`, err);
  res.status(status).json({ error: status === 500 ? '服务器内部错误' : err.message });
}

module.exports = { notFound, errorHandler };
