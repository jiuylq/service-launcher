/** 轻量事件订阅：store 与 SSE 封装的底层能力 */
export function createEmitter() {
  /** @type {Map<string, Set<Function>>} */
  const handlers = new Map();

  return {
    /**
     * 订阅事件
     * @param {string} event 事件名
     * @param {Function} fn 回调
     * @returns {() => void} 取消订阅函数
     */
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(fn);
      return () => this.off(event, fn);
    },
    off(event, fn) {
      handlers.get(event)?.delete(fn);
    },
    emit(event, payload) {
      handlers.get(event)?.forEach((fn) => fn(payload));
    },
  };
}
