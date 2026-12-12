/**
 * SSE 事件中心：维护所有已连接客户端并向其广播事件
 */
const clients = new Set();

/**
 * 向所有连接的浏览器客户端推送事件
 * @param {Object} evt 事件对象
 */
function broadcast(evt) {
  const data = `data: ${JSON.stringify(evt)}\n\n`;
  for (const res of clients) {
    try {
      res.write(data);
    } catch (e) {
      // 客户端已断开则忽略，close 事件会负责清理
    }
  }
}

/**
 * 注册一个新的 SSE 客户端
 * @param {import('http').ServerResponse} res 响应对象
 */
function addClient(res) {
  clients.add(res);
}

/**
 * 移除已断开的 SSE 客户端
 * @param {import('http').ServerResponse} res 响应对象
 */
function removeClient(res) {
  clients.delete(res);
}

module.exports = { broadcast, addClient, removeClient };
