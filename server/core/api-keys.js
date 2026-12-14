'use strict';

const crypto = require('crypto');
const { API_KEY } = require('../config/constants');

/** Cookie 中保存凭证哈希时使用的固定盐：页面令牌与 API Key 共用同一套算法 */
const COOKIE_SALT = 'sl-cookie:';

/** @returns {Buffer} 字符串的 sha256 摘要 */
const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();

/** @returns {string} 十六进制 sha256 */
const hex = (value) => digest(value).toString('hex');

/**
 * 定长比较，避免通过响应时间差异推测凭证
 * @param {Buffer} a
 * @param {Buffer} b
 */
function sameDigest(a, b) {
  return Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** @returns {Buffer} 凭证对应的登录 Cookie 值（Cookie 里不保存凭证明文） */
const cookieDigest = (credential) => digest(COOKIE_SALT + credential);

/**
 * 生成随机凭证
 * @param {string} [prefix] 前缀，便于在日志里辨认
 * @param {number} [bytes] 随机字节数
 * @returns {string}
 */
function generateKey(prefix = API_KEY.PREFIX, bytes = API_KEY.RANDOM_BYTES) {
  return prefix + crypto.randomBytes(bytes).toString('base64url');
}

/**
 * 生成一条凭证记录：只保存哈希与前缀，明文只在创建时返回一次
 * @param {string} key 完整凭证
 * @param {string} name 名称
 * @param {string} [idPrefix] id 前缀（'key' 为 API Key，'tok' 为访问令牌）
 * @returns {Object} 记录
 */
function createRecord(key, name, idPrefix = 'key') {
  const underscore = key.indexOf('_');
  return {
    id: `${idPrefix}-` + crypto.randomBytes(6).toString('hex'),
    name,
    prefix: key.slice(0, underscore >= 0 ? underscore + 6 : 9), // 仅用于在列表中辨认
    hash: hex(key),
    cookie: cookieDigest(key).toString('hex'),
    enabled: true,
    createdAt: new Date().toISOString(),
  };
}

/**
 * 在 Key 列表中查找匹配的 Key（只比较启用中的 Key）
 * @param {string} credential 请求带来的 Key
 * @param {Object[]} keys Key 记录
 * @returns {Object|null} 命中的记录
 */
function match(credential, keys) {
  if (typeof credential !== 'string' || credential === '') return null;
  const given = digest(credential);
  for (const key of keys || []) {
    if (!key.enabled) continue;
    if (sameDigest(given, Buffer.from(key.hash, 'hex'))) return key;
  }
  return null;
}

/**
 * 对外展示用的 Key 列表：不含密钥与哈希
 * @param {Object[]} keys Key 记录
 */
function publicView(keys) {
  return (keys || []).map(({ id, name, prefix, enabled, createdAt }) => ({ id, name, prefix, enabled, createdAt }));
}

module.exports = { COOKIE_SALT, digest, hex, sameDigest, cookieDigest, generateKey, createRecord, match, publicView };
