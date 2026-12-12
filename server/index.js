'use strict';

/**
 * Service Launcher - Windows 服务启动管理器（后端入口）
 * 启动方式：npm start（或双击 start.bat），浏览器访问 http://127.0.0.1:3777
 */
const fs = require('fs');
const { HTTP_PORT, HOST, PUBLIC_DIR, CONFIG_PATH, LOG_DIR, MAX_LOG_LINES, MAX_LOG_FILE_BYTES, TIMING } = require('./config/constants');
const { LogStore } = require('./core/log-store');
const { EventBus } = require('./core/event-bus');
const configStore = require('./core/config-store');
const { createServiceManager } = require('./core/service-manager');
const { createAuth } = require('./core/auth');
const { localHosts } = require('./core/port-probe');
const { createApp } = require('./app');

function main() {
  if (!fs.existsSync(PUBLIC_DIR)) {
    console.error(`✗ 找不到前端目录 ${PUBLIC_DIR}，请确认项目文件完整。`);
    process.exit(1);
  }
  fs.mkdirSync(LOG_DIR, { recursive: true });
  try {
    configStore.get(); // 启动时校验配置文件可读，损坏则直接报错而不是带着空配置运行
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  }

  const logStore = new LogStore({
    dir: LOG_DIR,
    maxLines: MAX_LOG_LINES,
    flushInterval: TIMING.LOG_FLUSH_INTERVAL,
    maxFileBytes: MAX_LOG_FILE_BYTES,
    // 服务可以单独配置日志目录（logDir）与日志文件名（logFile），未配置时使用全局日志目录与 <id>.log
    resolveService: (id) => configStore.get().services.find((item) => item.id === id) || null,
  });
  const bus = new EventBus(TIMING.SSE_HEARTBEAT);
  const auth = createAuth(configStore);
  logStore.onLine = (id, entry) => {
    bus.broadcast({ type: 'log', id, stream: entry.stream, line: entry.line, ts: entry.ts });
  };

  const manager = createServiceManager({ configStore, logStore, bus });
  const app = createApp({
    configStore,
    logStore,
    bus,
    manager,
    auth,
    meta: { configPath: CONFIG_PATH, logDir: LOG_DIR, port: HTTP_PORT },
  });

  const server = app.listen(HTTP_PORT, HOST || undefined, () => {
    const lanIps = localHosts().filter((h) => h !== '127.0.0.1');
    console.log('==============================================');
    console.log('  ⚡ Service Launcher 已启动');
    console.log(`  ➜ 本机访问: http://127.0.0.1:${HTTP_PORT}`);
    if (lanIps.length && !HOST) console.log(`  ➜ 局域网访问: ${lanIps.map((ip) => `http://${ip}:${HTTP_PORT}`).join(' 或 ')}`);
    if (auth.isEnabled()) console.log('  ➜ 已启用访问令牌：本机访问免令牌，其他设备访问需在页面输入令牌');
    console.log(`  ➜ 配置文件: ${CONFIG_PATH}`);
    console.log(`  ➜ 日志目录: ${LOG_DIR}`);
    console.log('  ➜ Ctrl+C 退出管理页面（不影响已启动的服务）');
    console.log('==============================================');
  });

  server.on('error', (err) => {
    // 端口被占用 = 已有实例在运行，明确报错退出，避免多个实例互相干扰
    if (err.code === 'EADDRINUSE') {
      console.error(`✗ 端口 ${HTTP_PORT} 已被占用：Service Launcher 已经在运行，请勿重复启动（浏览器打开 http://127.0.0.1:${HTTP_PORT} 即可）。`);
      process.exit(1);
    }
    throw err;
  });

  /** 退出管理页面：只关闭 HTTP 服务并落盘日志，不结束由本工具启动的服务进程 */
  const shutdown = () => {
    logStore.flush(() => {
      bus.close();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 1000).unref();
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // 单个请求/定时任务里的未捕获异常不应拖垮整个管理页面
  process.on('uncaughtException', (err) => console.error('[uncaught]', err));
}

main();
