'use strict';

const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '../..');

/** 读取正整数环境变量，未设置或非法时回退默认值 */
function envInt(name, fallback) {
  const value = Number.parseInt(process.env[name], 10);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

module.exports = Object.freeze({
  ROOT_DIR,
  /** 管理页面端口（环境变量 PORT 可覆盖） */
  HTTP_PORT: envInt('PORT', 3777),
  /** 监听地址（环境变量 HOST 可覆盖；默认所有网卡，可用 127.0.0.1 仅本机访问） */
  HOST: process.env.HOST || '',
  PUBLIC_DIR: path.join(ROOT_DIR, 'public'),
  CONFIG_PATH: process.env.CONFIG_PATH ? path.resolve(process.env.CONFIG_PATH) : path.join(ROOT_DIR, 'config.json'),
  LOG_DIR: process.env.LOG_DIR ? path.resolve(process.env.LOG_DIR) : path.join(ROOT_DIR, 'logs'),

  /** 每个服务在内存中保留的日志行数上限（环形缓冲） */
  MAX_LOG_LINES: 2000,
  /** 单个日志文件超过该大小后轮转为一份备份 */
  MAX_LOG_FILE_BYTES: 5 * 1024 * 1024,

  /** 服务配置字段的取值范围 */
  LIMITS: Object.freeze({
    PORT_MIN: 1,
    PORT_MAX: 65535,
    ORDER_MAX: 9999, // 启动顺序
    DELAY_MAX_SECONDS: 3600, // 启动延迟
    API_KEY_NAME_MAX: 40, // API Key 名称长度
    TOKEN_NAME_MAX: 40, // 访问令牌名称长度
  }),

  /** 服务运行状态 */
  STATUS: Object.freeze({
    IDLE: 'idle', // 未启动
    CHECKING: 'checking', // 启动前检查
    STARTING: 'starting', // 启动中（等待端口就绪）
    RUNNING: 'running', // 运行中（本工具启动）
    ALREADY: 'already', // 端口已通，服务在外部/以守护进程方式运行
    STOPPING: 'stopping', // 停止中
    STOPPED: 'stopped', // 已停止（命令任务：执行完成）
    FAILED: 'failed', // 异常退出
  }),

  /** 各类超时与轮询间隔（毫秒） */
  TIMING: Object.freeze({
    PORT_PROBE_TIMEOUT: 800, // 单个地址端口探测超时
    READY_POLL_DELAY: 800, // 启动后首次探测端口的延迟
    READY_POLL_INTERVAL: 1500, // 端口就绪轮询间隔
    READY_POLL_MAX: 80, // 端口就绪轮询次数上限（约 2 分钟）
    NO_PORT_READY_DELAY: 1000, // 未配端口的服务，启动多久后视为运行中
    STOP_VERIFY_DELAY: 3000, // 停止指令下发后复查端口的延迟
    KILL_RECHECK_DELAY: 2500, // 按端口强杀后再次复查的延迟
    RECONCILE_INTERVAL: 10000, // 外部服务状态对账间隔
    SSE_HEARTBEAT: 25000, // SSE 心跳间隔
    LOG_FLUSH_INTERVAL: 300, // 日志落盘合并窗口
    BATCH_POLL_INTERVAL: 500, // 批量启动时轮询服务是否就绪的间隔
    BATCH_READY_TIMEOUT: 60000, // 批量启动时等待单个服务就绪的上限
    RESTART_POLL_INTERVAL: 300, // 重启时轮询服务是否已停止的间隔
    RESTART_STOP_TIMEOUT: 15000, // 重启时等待服务停止的上限
  }),

  /** 访问令牌 */
  AUTH: Object.freeze({
    COOKIE_NAME: 'sl_token', // 登录后写入的 Cookie 名（HttpOnly）
    COOKIE_MAX_AGE: 2592000, // 默认登录态保留 30 天（配置文件里的旧令牌）
    COOKIE_MAX_AGE_PERMANENT: 31536000, // 页面生成的「永久」令牌，Cookie 保留 365 天
    MAX_FAILURES: 5, // 连续失败达到该次数后暂时锁定
    LOCK_MS: 5000, // 锁定时长
    FAILURE_DELAY: 300, // 凭证错误时的响应延迟，降低暴力猜测速度
    TOKEN_PREFIX: 'slt_', // 页面生成的令牌前缀
    TOKEN_RANDOM_BYTES: 24, // 与 API Key 相同强度
    TTL_MAX_DAYS: 365, // 登录有效期上限（天），0 表示永久
    TTL_OPTIONS: [1, 7, 30, 90, 365, 0], // 页面上可选的有效期（天）
  }),

  /** API Key：给第三方程序调用接口用的凭证 */
  API_KEY: Object.freeze({
    PREFIX: 'slk_', // 便于在日志和配置里一眼认出来
    RANDOM_BYTES: 24, // 生成 32 位随机串
    MAX_NAME: 40, // 名称长度上限
  }),
});
