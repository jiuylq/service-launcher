/**
 * 服务日志中心：内存环形缓冲 + SSE 实时广播 + 落盘持久化
 */
const fs = require('fs');
const path = require('path');
const { LOG_DIR } = require('./paths');
const { broadcast } = require('./events');

const MAX_LOG_LINES = 2000; // 每个服务保留的日志行数上限（环形缓冲）

/** id -> [{ ts, stream, line }] */
const logs = new Map();

/**
 * 向某个服务追加日志（内存缓冲 + SSE 广播 + 落盘到 logs/<id>.log 持久化）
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
  // 持久化：追加写入 logs/<id>.log（文件名替换 Windows 非法字符）
  const ts = new Date().toLocaleString('sv-SE'); // YYYY-MM-DD HH:mm:ss
  const safeId = String(id).replace(/[\\/:*?"<>|]/g, '_');
  fs.appendFile(path.join(LOG_DIR, safeId + '.log'), `[${ts}][${stream}] ${line}\n`, 'utf8', () => {});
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
 * 清空某个服务的内存日志（新一轮启动时调用）
 * @param {string} id 服务 id
 */
function resetLogs(id) {
  logs.set(id, []);
}

module.exports = { pushLog, getLogs, resetLogs, MAX_LOG_LINES };
