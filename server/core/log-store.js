'use strict';

const fs = require('fs');
const path = require('path');

const STREAMS = new Set(['out', 'err', 'system']);
const UNSAFE_CHARS = /[\\/:*?"<>|]/g;

/**
 * 日志存储：内存环形缓冲（供页面回放）+ 合并批量落盘 + 行回调（供 SSE 广播）
 * 每个服务的日志写入「<日志目录>/<日志文件名>」。目录默认为全局目录，文件名默认为 <id>.log，
 * 两者都可以按服务单独指定（logDir / logFile）
 */
class LogStore {
  /**
   * @param {Object} options
   * @param {string} options.dir 全局日志目录
   * @param {number} options.maxLines 每个服务在内存中保留的行数
   * @param {number} options.flushInterval 落盘合并窗口（毫秒）
   * @param {number} options.maxFileBytes 单个日志文件轮转阈值
   * @param {(id: string) => Object|null} [options.resolveService] 返回某个服务的配置（用于读取 logDir / logFile），缺省一律使用全局设置
   */
  constructor({ dir, maxLines, flushInterval, maxFileBytes, resolveService }) {
    this.dir = dir;
    this.maxLines = maxLines;
    this.flushInterval = flushInterval;
    this.maxFileBytes = maxFileBytes;
    this.resolveService = resolveService || (() => null);
    /** @type {Map<string, Array<{ts: number, stream: string, line: string}>>} */
    this.buffers = new Map();
    /** @type {Map<string, string>} 待写入文件的日志文本（按服务合并） */
    this.pending = new Map();
    this.flushTimer = null;
    this.warnedFiles = new Set();
    /** @type {Set<string>} 已确认存在的日志目录 */
    this.readyDirs = new Set();
    /** @type {(id: string, entry: Object) => void} 有新日志行时触发 */
    this.onLine = null;
  }

  /**
   * 某个服务的日志文件完整路径
   * @param {Object} svc 服务配置（服务已被删除等拿不到配置时，可只传 { id }）
   * @returns {string}
   */
  pathOf(svc) {
    const dir = svc.logDir || this.dir;
    // 未写扩展名时补上 .log；服务 id 可能含有个别不适合做文件名的字符，统一替换
    const base = svc.logFile || String(svc.id).replace(UNSAFE_CHARS, '_');
    return path.join(dir, path.extname(base) ? base : `${base}.log`);
  }

  /** @param {string} id 服务 id @returns {string} 该服务的日志目录 */
  dirOf(id) {
    return path.dirname(this.fileOf(id));
  }

  /** @param {string} id 服务 id @returns {string} 该服务当前应写入的日志文件完整路径 */
  fileOf(id) {
    return this.pathOf(this.resolveService(id) || { id });
  }

  /**
   * 追加一行日志：写入内存缓冲、触发行回调、排队落盘
   * @param {string} id 服务 id
   * @param {string} stream 来源 stdout / stderr / system
   * @param {string} line 日志行
   */
  append(id, stream, line) {
    const name = STREAMS.has(stream) ? stream : 'system';
    const entry = { ts: Date.now(), stream: name, line };
    let buffer = this.buffers.get(id);
    if (!buffer) {
      buffer = [];
      this.buffers.set(id, buffer);
    }
    buffer.push(entry);
    if (buffer.length > this.maxLines) buffer.splice(0, buffer.length - this.maxLines);

    if (this.onLine) this.onLine(id, entry);

    const stamp = new Date(entry.ts).toLocaleString('sv-SE'); // YYYY-MM-DD HH:mm:ss
    const text = `[${stamp}][${name}] ${line}\n`;
    this.pending.set(id, (this.pending.get(id) || '') + text);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), this.flushInterval);
      if (this.flushTimer.unref) this.flushTimer.unref();
    }
  }

  /** 新一轮启动：清空该服务的内存日志（页面只显示本轮日志，文件日志继续追加历史） */
  reset(id) {
    this.buffers.set(id, []);
  }

  /** @returns {Array} 指定服务的内存日志 */
  get(id) {
    return this.buffers.get(id) || [];
  }

  /** @returns {Object} 全部服务的内存日志，键为服务 id */
  getAll() {
    return Object.fromEntries(this.buffers);
  }

  /** 把排队的日志写入磁盘 */
  flush(done) {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    const batch = this.pending;
    this.pending = new Map();
    for (const [id, text] of batch) this.appendFile(id, text);
    if (done) done();
  }

  /** 追加写入；目录不存在时自动创建，文件超过阈值时先轮转为一份备份 */
  appendFile(id, text) {
    const file = this.fileOf(id);
    const dir = path.dirname(file);
    const ext = path.extname(file);
    const write = () => fs.appendFile(file, text, 'utf8', (err) => this.warn(file, err));
    const rotate = () => fs.stat(file, (err, stat) => {
      if (err || stat.size <= this.maxFileBytes) return write();
      fs.rename(file, path.join(dir, `${path.basename(file, ext)}.1${ext}`), () => write());
    });

    if (this.readyDirs.has(dir)) return rotate();
    fs.mkdir(dir, { recursive: true }, (err) => {
      if (err) return this.warn(file, err);
      this.readyDirs.add(dir);
      rotate();
    });
  }

  warn(file, err) {
    if (!err) return;
    if (err.code === 'ENOENT') this.readyDirs.delete(path.dirname(file)); // 目录被删除后，下次写入前重新创建
    if (this.warnedFiles.has(file)) return;
    this.warnedFiles.add(file); // 同一个文件只提示一次，避免刷屏
    console.error(`[logs] 写入日志文件失败 ${file}: ${err.message}`);
  }
}

module.exports = { LogStore };
