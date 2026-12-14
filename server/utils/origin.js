'use strict';

/**
 * 判断 Origin 与当前请求是否同源（同主机 + 同端口）
 * 用于区分「页面自己的请求」与「其他站点的跨域请求」
 * @param {string} origin Origin 请求头
 * @param {string} host Host 请求头
 */
function isSameOrigin(origin, host) {
  try {
    return new URL(origin).host === String(host || '');
  } catch (e) {
    return false;
  }
}

module.exports = { isSameOrigin };
