/**
 * Service Launcher - Windows 服务启动管理器（Express 后端入口）
 *
 * 开发：根目录 `npm run dev`（Express + Vite 并行，Vite 将 /api 代理到 3777）
 * 生产：`npm run build` 后 `npm start`，由 Express 托管 web/dist 静态资源
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const { LOG_DIR, WEB_DIST_DIR, CONFIG_PATH } = require('./paths');
const { localHosts } = require('./ports');
const { initLogStorage } = require('./log-store');
const apiRouter = require('./routes');

const HTTP_PORT = 3777; // 管理页面端口
const INDEX_HTML = path.join(WEB_DIST_DIR, 'index.html');

initLogStorage(); // 确保日志目录存在，并清理过期的历史日志

const app = express();
app.disable('x-powered-by');
app.use(express.json());

// ---- REST API + SSE ----
app.use('/api', apiRouter);

// ---- 前端静态资源（生产构建产物） ----
app.use(express.static(WEB_DIST_DIR));

// 前端未构建时的友好提示（开发时请直接访问 Vite 地址）
app.get('/', (req, res, next) => {
  if (fs.existsSync(INDEX_HTML)) return next();
  res.status(503).type('html').send(
    '<h1>Service Launcher 前端尚未构建</h1>' +
    '<p>开发模式：在项目根目录执行 <code>npm run dev</code>，然后访问 <a href="http://127.0.0.1:5173">http://127.0.0.1:5173</a>。</p>' +
    '<p>生产模式：执行 <code>npm run build</code> 后重启服务。</p>'
  );
});

// SPA 兜底：非 API 的 GET 请求统一返回 index.html
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || !fs.existsSync(INDEX_HTML)) return next();
  res.sendFile(INDEX_HTML);
});

// ---- 统一错误处理 ----
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (req.path.startsWith('/api/')) {
    return res.status(status).json({ error: err.message || 'internal error' });
  }
  res.status(status).send(err.message || 'internal error');
});

const server = app.listen(HTTP_PORT, () => {
  // 不绑定具体地址 = 监听本机所有网卡，局域网内其他设备可通过本机 IP 访问管理页面
  const lanIps = localHosts().filter((h) => h !== '127.0.0.1');
  console.log('==============================================');
  console.log('  ⚡ Service Launcher 已启动');
  console.log(`  ➜ 本机访问: http://127.0.0.1:${HTTP_PORT}`);
  if (lanIps.length) console.log(`  ➜ 局域网访问: http://${lanIps.join(' 或 http://')}:${HTTP_PORT}`);
  console.log(`  ➜ 前端资源: ${fs.existsSync(INDEX_HTML) ? WEB_DIST_DIR : `${WEB_DIST_DIR}（未构建，npm run build）`}`);
  console.log(`  ➜ 配置文件: ${CONFIG_PATH}`);
  console.log(`  ➜ 日志目录: ${LOG_DIR}`);
  console.log('  ➜ Ctrl+C 退出管理页面（不影响已启动的服务）');
  console.log('==============================================');
});

server.on('error', (err) => {
  // 端口被占用 = 已有实例在运行，明确报错退出，避免出现多个实例互相干扰
  if (err.code === 'EADDRINUSE') {
    console.error('✗ 端口 3777 已被占用：Service Launcher 已经在运行，请勿重复启动（浏览器打开 http://127.0.0.1:3777 即可）。');
    process.exit(1);
  }
  throw err;
});
