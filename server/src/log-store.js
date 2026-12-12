/**
 * 服务日志中心：内存环形缓冲 + SSE 实时广播 + 落盘持久化
 *
 * 磁盘策略：
 * - 每次启动服务生成一个独立文件：logs/<服务id>/<启动时间>-<序号>.log
 * - 同一轮运行不按大小切分，也不限制单个服务的日志文件数量
 * - 仅当 config.json 中 logging.autoClean 为 true 时，按 logging.retentionDays 自动删除旧日志
 *   （默认关闭，不会自动删除任何历史日志）
 */
const fs = require('fs');
const path = require('path');
const { LOG_DIR, CONFIG_PATH } = require('./paths');
const { broadcast } = require('./events');

const MAX_LOG_LINES = 2000; // 每个服务保留的内存日志行数上限（环形缓冲）
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 30;

/** id -> [{ ts, stream, line }] */
const logs = new Map();

/** id -> { file } 当前正在写入的日志文件 */
const currentFiles = new Map();

/** id -> number 文件名序号，避免同一秒内多次启动重名 */
const fileSeq = new Map();

/** 文件路径 -> 未完成的异步写入次数（有写入的文件不删除） */
const pendingWrites = new Map();

/**
 * 服务 id 转为安全的目录名（替换 Windows 非法字符）
 * @param {string} id 服务 id
 * @returns {string}
 */
function safeIdOf(id) {
  return String(id).replace(/[\\/:*?"<>|]/g, '_');
}

/**
 * 某个服务的日志目录
 * @param {string} id 服务 id
 * @returns {string}
 */
function serviceLogDir(id) {
  return path.join(LOG_DIR, safeIdOf(id));
}

/**
 * 文件名用的时间戳：YYYYMMDD-HHmmss
 * @param {Date} [d] 时间
 * @returns {string}
 */
function fileStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 读取日志自动清理配置（直接从 config.json 读取，避免与 config 模块循环依赖）
 * @returns {{autoClean: boolean, retentionDays: number}}
 */
function readLogOptions() {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    const raw = cfg && typeof cfg.logging === 'object' && cfg.logging ? cfg.logging : {};
    const days = Number(raw.retentionDays);
    return {
      autoClean: raw.autoClean === true,
      retentionDays: Number.isFinite(days) && days > 0 ? days : DEFAULT_RETENTION_DAYS,
    };
  } catch (e) {
    return { autoClean: false, retentionDays: DEFAULT_RETENTION_DAYS };
  }
}

/**
 * 删除目录中超过保留期限的 .log 文件
 * 正在写入的文件和仍有异步写入的文件会被跳过
 * @param {string} dir 目录
 * @param {number} cutoff 过期时间戳
 * @param {Set<string>} active 当前正在写入的文件集合
 */
function cleanDir(dir, cutoff, active) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    return; // 目录不存在
  }
  for (const name of names) {
    if (!name.endsWith('.log')) continue;
    const file = path.join(dir, name);
    if (active.has(file) || pendingWrites.has(file)) continue;
    try {
      const stat = fs.statSync(file);
      if (stat.isFile() && stat.mtimeMs < cutoff) fs.unlink(file, () => {});
    } catch (e) {
      // 文件已被删除等场景，忽略
    }
  }
}

/**
 * 按配置清理旧日志（autoClean 未开启时不做任何删除）
 * 同时覆盖旧版直接放在 logs/ 根目录下的 <id>.log 文件
 */
function cleanOldLogs() {
  const { autoClean, retentionDays } = readLogOptions();
  if (!autoClean) return;
  const cutoff = Date.now() - retentionDays * DAY_MS;
  const active = new Set([...currentFiles.values()].map((c) => c.file));
  cleanDir(LOG_DIR, cutoff, active);
  let entries;
  try {
    entries = fs.readdirSync(LOG_DIR, { withFileTypes: true });
  } catch (e) {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) cleanDir(path.join(LOG_DIR, entry.name), cutoff, active);
  }
}

/**
 * 新建一个日志文件（每次启动服务时调用）
 * @param {string} id 服务 id
 * @returns {{file: string}}
 */
function newLogFile(id) {
  const dir = serviceLogDir(id);
  fs.mkdirSync(dir, { recursive: true });
  const base = fileStamp();
  let seq = (fileSeq.get(id) || 0) + 1;
  let file = path.join(dir, `${base}-${seq}.log`);
  while (fs.existsSync(file)) {
    seq += 1;
    file = path.join(dir, `${base}-${seq}.log`);
  }
  fileSeq.set(id, seq);
  const current = { file };
  currentFiles.set(id, current);
  cleanOldLogs();
  return current;
}

/** 获取当前日志文件（首次写入时懒创建） */
function currentLogFile(id) {
  return currentFiles.get(id) || newLogFile(id);
}

/**
 * 异步追加写入并记录未完成写入，供清理逻辑判断是否安全删除
 * @param {string} file 文件路径
 * @param {string} text 内容
 */
function appendTracked(file, text) {
  pendingWrites.set(file, (pendingWrites.get(file) || 0) + 1);
  fs.appendFile(file, text, 'utf8', () => {
    const left = (pendingWrites.get(file) || 1) - 1;
    if (left > 0) pendingWrites.set(file, left);
    else pendingWrites.delete(file);
  });
}

/**
 * 向某个服务追加日志（内存缓冲 + SSE 广播 + 落盘）
 * 同一轮运行始终写入同一个文件，不做大小切分
 * @param {string} id 服务 id
 * @param {string} stream 来源（stdout/stderr/system）
 * @param {string} line 日志行
 */
function pushLog(id, stream, line) {
  if (!logs.has(id)) logs.set(id, []);
  const buf = logs.get(id);
  const entry = { ts: Date.now(), stream, line };
  buf.push(entry);
  if (buf.length > MAX_LOG_LINES) buf.splice(0, buf.length - MAX_LOG_LINES);
  broadcast({ type: 'log', id, ts: entry.ts, stream, line });

  // 持久化：写入 logs/<id>/<启动时间>-<序号>.log
  const text = `[${new Date(entry.ts).toLocaleString('sv-SE')}][${stream}] ${line}\n`;
  try {
    appendTracked(currentLogFile(id).file, text);
  } catch (e) {
    // 落盘失败不影响服务运行与页面日志
  }
}

/**
 * 读取某个服务当前这一轮的内存日志
 * @param {string} id 服务 id
 * @returns {Array<{ts:number, stream:string, line:string}>}
 */
function getLogs(id) {
  return logs.get(id) || [];
}

/**
 * 新一轮启动：清空内存日志，并切换到新的日志文件
 * @param {string} id 服务 id
 */
function resetLogs(id) {
  logs.set(id, []);
  currentFiles.delete(id);
  try {
    newLogFile(id);
  } catch (e) {
    // 目录创建失败时保持懒创建，不影响启动流程
  }
}

/**
 * 初始化日志存储：确保目录存在，并按配置清理一次旧日志
 */
function initLogStorage() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  cleanOldLogs();
}

module.exports = {
  pushLog,
  getLogs,
  resetLogs,
  initLogStorage,
  cleanOldLogs,
  readLogOptions,
  MAX_LOG_LINES,
};
