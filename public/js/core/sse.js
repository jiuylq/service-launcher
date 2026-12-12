const RECONNECT_DELAY = 3000; // 连接被服务端拒绝后的重试间隔

/**
 * 封装 EventSource：按事件的 type 字段分发给对应处理函数，并上报连接/重连状态
 * @param {string} url SSE 地址
 * @param {Object} handlers 事件处理函数集合；额外支持 onOpen(reconnected) 与 onError
 * @returns {{close: () => void}}
 */
export function createSse(url, handlers) {
  let source = null;
  let dropCount = 0; // 断开次数：用于区分首次连接与断线重连
  let retryTimer = null;

  const connect = () => {
    source = new EventSource(url);
    source.onopen = () => {
      const reconnected = dropCount > 0;
      dropCount = 0;
      handlers.onOpen?.(reconnected);
    };
    source.onmessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (err) {
        return; // 忽略无法解析的帧
      }
      const handler = typeof data.type === 'string' ? handlers[data.type] : null;
      if (typeof handler === 'function') handler(data);
    };
    source.onerror = () => {
      dropCount += 1; // 网络中断由浏览器自动重连
      handlers.onError?.();
      // 连接被服务端拒绝（如需要重新登录）时浏览器不会再重试，这里延迟后重连
      if (source.readyState === EventSource.CLOSED) {
        source.close();
        retryTimer = setTimeout(connect, RECONNECT_DELAY);
      }
    };
  };

  connect();
  return {
    close() {
      clearTimeout(retryTimer);
      source?.close();
    },
  };
}
