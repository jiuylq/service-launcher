'use strict';

/**
 * SSE 事件总线：管理所有已连接的浏览器客户端，并向它们广播事件
 */
class EventBus {
  /**
   * @param {number} heartbeatMs 心跳间隔；定期发送注释帧，防止连接被代理/浏览器判定空闲而断开
   */
  constructor(heartbeatMs) {
    /** @type {Set<import('http').ServerResponse>} */
    this.clients = new Set();
    this.heartbeatTimer = setInterval(() => this.heartbeat(), heartbeatMs);
    if (this.heartbeatTimer.unref) this.heartbeatTimer.unref();
  }

  /**
   * 接入一个客户端并发送初始帧
   * @param {import('http').ServerResponse} res SSE 响应对象
   */
  add(res) {
    res.write('retry: 2000\n\n'); // 断线后浏览器 2 秒自动重连
    this.clients.add(res);
  }

  /** @param {import('http').ServerResponse} res */
  remove(res) {
    this.clients.delete(res);
  }

  get size() {
    return this.clients.size;
  }

  /**
   * 向所有客户端写入一段 SSE 文本，已断开的连接会被移除
   * @param {string} chunk 符合 SSE 协议的文本
   */
  write(chunk) {
    for (const res of this.clients) {
      try {
        if (res.writableEnded || res.destroyed) throw new Error('closed');
        res.write(chunk);
      } catch (e) {
        this.clients.delete(res); // 客户端已断开
      }
    }
  }

  /**
   * 向所有客户端广播事件
   * @param {Object} evt 事件对象
   */
  broadcast(evt) {
    if (!this.clients.size) return;
    this.write(`data: ${JSON.stringify(evt)}\n\n`);
  }

  /** 发送注释帧作为心跳 */
  heartbeat() {
    this.write(': ping\n\n');
  }

  close() {
    clearInterval(this.heartbeatTimer);
    for (const res of this.clients) {
      try {
        res.end();
      } catch (e) {
        /* 忽略 */
      }
    }
    this.clients.clear();
  }
}

module.exports = { EventBus };
