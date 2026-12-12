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
  }),
});
