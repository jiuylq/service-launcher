'use strict';

const { StringDecoder } = require('string_decoder');

const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;
/** 未换行缓冲区上限：避免进度条等不换行输出把内存撑大 */
const MAX_PENDING_CHARS = 64 * 1024;

/**
 * 子进程输出分行器：把流式 chunk 拆成完整的行，行尾不完整部分留待下一个 chunk。
 * 使用 StringDecoder 保证被 chunk 截断的多字节字符（中文）能正确拼接。
 */
class LineSplitter {
  /**
   * @param {(stream: string, line: string) => void} onLine 每拆出一行回调一次
   * @param {string[]} streams 需要处理的流名称，如 ['out', 'err']
   */
  constructor(onLine, streams = ['out', 'err']) {
    this.onLine = onLine;
    this.decoders = {};
    this.rest = {};
    for (const stream of streams) {
      this.decoders[stream] = new StringDecoder('utf8');
      this.rest[stream] = '';
    }
  }

  /**
   * 写入一个输出块
   * @param {string} stream 流名称
   * @param {Buffer} chunk 输出块
   */
  write(stream, chunk) {
    const decoder = this.decoders[stream];
    if (!decoder) return;
    let text = this.rest[stream] + decoder.write(chunk);
    if (text.length > MAX_PENDING_CHARS) {
      // 长时间不换行：直接当作一行输出，释放缓冲
      this.emit(stream, text);
      this.rest[stream] = '';
      return;
    }
    const lines = text.split(/\r?\n/);
    this.rest[stream] = lines.pop(); // 最后一行可能不完整
    for (const line of lines) this.emit(stream, line);
  }

  /** 流结束时冲刷残留内容 */
  flush() {
    for (const stream of Object.keys(this.decoders)) {
      const tail = this.rest[stream] + this.decoders[stream].end();
      this.rest[stream] = '';
      this.emit(stream, tail);
    }
  }

  emit(stream, line) {
    const clean = line.replace(/\r$/, '').replace(ANSI_RE, '');
    if (clean.trim()) this.onLine(stream, clean);
  }
}

module.exports = { LineSplitter };
