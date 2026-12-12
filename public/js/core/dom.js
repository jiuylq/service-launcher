const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * 选择单个元素
 * @param {string} selector 选择器
 * @param {ParentNode} [root] 查找范围
 * @returns {HTMLElement|null}
 */
export const $ = (selector, root = document) => root.querySelector(selector);

/**
 * 选择多个元素
 * @param {string} selector 选择器
 * @param {ParentNode} [root] 查找范围
 * @returns {HTMLElement[]}
 */
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/** HTML 转义（用于插入 innerHTML 的文本） */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ENTITIES[ch]);
}

/**
 * 时间戳格式化为 HH:mm:ss
 * @param {number} [ts] 时间戳，缺省为当前时间
 */
export function formatTime(ts = Date.now()) {
  const d = new Date(ts);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

/**
 * 等待指定毫秒
 * @param {number} ms
 */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
