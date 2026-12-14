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
const { createCors } = require('./core/cors');
const { localHosts } = require('./core/port-probe');
const { createApp } = require('./app');

/** 终端显示宽度：中日韩文字、全角符号占 2 列，其余按 1 列（用于对齐控制台输出） */
function displayWidth(text) {
  let width = 0;
  for (const ch of text) width += /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1;
  return width;
}

/** 在分隔线之间输出启动信息；分隔线按最长一行自动撑开，避免内容超出边框 */
function printBanner(lines) {
  const width = Math.max(...lines.map(displayWidth)) + 1;
  const bar = '='.repeat(width);
  console.log(bar);
  for (const line of lines) console.log(line);
  console.log(bar);
}

/**
 * 访问地址：每个局域网地址单独一行，续行缩进与地址起始列对齐，避免挤成一行后换行错位
 * @param {string[]} lanIps 局域网地址
 * @param {string} host 监听地址（指定了监听地址时不列出局域网地址）
 * @returns {string[]}
 */
function accessLines(lanIps, host) {
  const rows = [{ label: '本机访问', url: `http://127.0.0.1:${HTTP_PORT}` }];
  if (lanIps.length && !host) {
    lanIps.forEach((ip, index) => rows.push({ label: index === 0 ? '局域网访问' : '', url: `http://${ip}:${HTTP_PORT}` }));
  }
  const labelWidth = Math.max(...rows.map((row) => displayWidth(row.label))) + 1; // +1 为冒号
  const urlColumn = displayWidth('  ➜ ') + labelWidth + 2; // 地址统一从这个显示列开始
  return rows.map(({ label, url }) => {
    const head = label ? `  ➜ ${label}:` : '';
    return `${head}${' '.repeat(urlColumn - displayWidth(head))}${url}`;
  });
}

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
  const cors = createCors(configStore);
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
    cors,
    meta: { configPath: CONFIG_PATH, logDir: LOG_DIR, port: HTTP_PORT },
  });

  const server = app.listen(HTTP_PORT, HOST || undefined, () => {
    // 169.254.* 是系统自动分配的临时地址（不能用于访问），不列出来；地址顺序保持稳定
    const lanIps = localHosts().filter((ip) => ip !== '127.0.0.1' && !ip.startsWith('169.254.')).sort();
    const enabledKeys = configStore.get().apiKeys.keys.filter((key) => key.enabled).length;
    const enabledTokens = configStore.get().auth.tokens.filter((token) => token.enabled).length + (configStore.get().auth.token ? 1 : 0);
    const origins = configStore.get().cors.origins;
    printBanner([
      '  ⚡ Service Launcher 已启动',
      ...accessLines(lanIps, HOST),
      '  ➜ 接口文档: http://127.0.0.1:' + HTTP_PORT + '/docs/（仅本机可访问）',
      ...(auth.isEnabled()
        ? [`  ➜ 访问控制: 已启用（本机免凭证；其他来源需 ${enabledTokens} 个令牌或 ${enabledKeys} 个 API Key）`]
        : ['  ➜ 访问控制: 未启用（仅限本机或可信网络使用）']),
      ...(origins.length ? [`  ➜ 跨域白名单: ${origins.join(', ')}`] : []),
      `  ➜ 配置文件: ${CONFIG_PATH}`,
      `  ➜ 日志目录: ${LOG_DIR}`,
      '  ➜ Ctrl+C 退出管理页面（不影响已启动的服务）',
    ]);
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
