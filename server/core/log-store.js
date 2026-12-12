'use strict';

const fs = require('fs');
const path = require('path');

const STREAMS = new Set(['out', 'err', 'system']);

/**
 * 日志存储：内存环形缓冲（供页面回放）+ 合并批量落盘（logs/<id>.log）+ 行回调（供 SSE 广播）
 */
class LogStore {
  /**
   * @param {Object} options
   * @param {string} options.dir 日志目录
   * @param {number} options.maxLines 每个服务在内存中保留的行数
   * @param {number} options.flushInterval 落盘合并窗口（毫秒）
   * @param {number} options.maxFileBytes 单个日志文件轮转阈值
   */
  constructor({ dir, maxLines, flushInterval, maxFileBytes }) {
    this.dir = dir;
    this.maxLines = maxLines;
    this.flushInterval = flushInterval;
    this.maxFileBytes = maxFileBytes;
    /** @type {Map<string, Array<{ts: number, stream: string, line: string}>>} */
    this.buffers = new Map();
    /** @type {Map<string, string>} 待写入文件的日志文本（按服务合并） */
    this.pending = new Map();
    this.flushTimer = null;
    this.warnedFiles = new Set();
    /** @type {(id: string, entry: Object) => void} 有新日志行时触发 */
    this.onLine = null;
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

  /** 追加写入；文件超过阈值时先轮转为一份备份 */
  appendFile(id, text) {
    const file = path.join(this.dir, String(id).replace(/[\\/:*?"<>|]/g, '_') + '.log');
    const write = () => fs.appendFile(file, text, 'utf8', (err) => this.warn(file, err));
    fs.stat(file, (err, stat) => {
      if (err || stat.size <= this.maxFileBytes) return write();
      fs.rename(file, file.replace(/\.log$/, '') + '.1.log', () => write());
    });
  }

  warn(file, err) {
    if (!err || this.warnedFiles.has(file)) return;
    this.warnedFiles.add(file); // 同一个文件只提示一次，避免刷屏
    console.error(`[logs] 写入日志文件失败 ${file}: ${err.message}`);
  }
}

module.exports = { LogStore };
