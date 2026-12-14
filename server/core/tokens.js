'use strict';

const { AUTH } = require('../config/constants');
const { generateKey, createRecord: createKeyRecord, match: matchKey } = require('./api-keys');

/**
 * 访问令牌：页面登录用的凭证，与 API Key 分开管理
 * - 令牌只保存哈希与前缀，明文只在创建时返回一次
 * - 每把令牌可以设置「登录有效期」：到期后浏览器需要重新输入令牌
 */

/** @returns {string} 新令牌（slt_ + 随机串） */
function generateToken() {
  return generateKey(AUTH.TOKEN_PREFIX, AUTH.TOKEN_RANDOM_BYTES);
}

/**
 * @param {string} token 完整令牌
 * @param {string} name 名称
 * @param {number} ttlDays 登录有效期（天），0 表示永久
 * @returns {Object} 记录
 */
function createRecord(token, name, ttlDays) {
  return { ...createKeyRecord(token, name, 'tok'), ttlDays };
}

/**
 * 查找匹配的令牌
 * @param {string} credential 提交的凭证
 * @param {Object[]} records 启用中的令牌记录
 * @returns {Object|null}
 */
function match(credential, records) {
  return matchKey(credential, records);
}

/**
 * 登录态的最长保留时间
 * @param {Object} record 令牌记录
 * @returns {number} 秒
 */
function cookieMaxAge(record) {
  const days = Number(record && record.ttlDays);
  return days > 0 ? Math.min(days * 86400, AUTH.TTL_MAX_DAYS * 86400) : AUTH.COOKIE_MAX_AGE_PERMANENT;
}

/**
 * @param {Object[]} records 令牌记录
 * @returns {Object[]} 对外展示字段（不含令牌与哈希）
 */
function publicView(records) {
  return (records || []).map(({ id, name, prefix, enabled, ttlDays, createdAt }) => ({
    id,
    name,
    prefix,
    enabled,
    ttlDays: Number(ttlDays) > 0 ? Number(ttlDays) : 0,
    createdAt,
  }));
}

module.exports = { generateToken, createRecord, match, cookieMaxAge, publicView };
