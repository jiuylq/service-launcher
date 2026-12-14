'use strict';

const fs = require('fs');
const path = require('path');
const { CONFIG_PATH, LIMITS, AUTH } = require('../config/constants');
const { ApiError } = require('../utils/errors.js');

const TYPE_SERVICE = 'service';
const TYPE_COMMAND = 'command';
const SERVICE_TYPES = [TYPE_SERVICE, TYPE_COMMAND];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Windows 文件名禁用字符（路径分隔符等） */
const FILE_NAME_UNSAFE_RE = /[\\/:*?"<>|]/;
/** 文件名不能以点开头或结尾（否则资源管理器无法正常显示和打开）；首尾空白已在读取时去掉 */
const FILE_NAME_EDGE_RE = /^\.|\.$/;

/**
 * 日志文件名是否合法：只是一个文件名，不带路径
 * @param {string} name 文件名
 */
function isValidLogFileName(name) {
  return !FILE_NAME_UNSAFE_RE.test(name) && !FILE_NAME_EDGE_RE.test(name);
}
const TMP_SUFFIX = '.tmp';

let cache = { key: null, cfg: null };

/** 文件指纹（mtime + 大小）：用于判断缓存是否仍然有效 */
function fileKey() {
  try {
    const stat = fs.statSync(CONFIG_PATH);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch (e) {
    return null;
  }
}

/** 取出字符串字段并去掉首尾空白 */
function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 解析整数配置项：缺省时返回默认值，超出范围则报错
 * @param {*} value 原始值
 * @param {number|null} fallback 缺省值
 * @param {number} min 最小值
 * @param {number} max 最大值
 * @param {string} label 字段中文名（用于错误提示）
 * @returns {number|null}
 */
function toInteger(value, fallback, min, max, label) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw ApiError.badRequest(`${label}必须是 ${min}-${max} 的整数`);
  }
  return num;
}

/**
 * 规范化访问令牌配置
 * - token：向后兼容旧配置里的单令牌，没有有效期，只能手工改 config.json 或清除
 * - tokens：页面创建的令牌，每把可以设置登录有效期
 * @param {*} raw 原始配置
 * @returns {{token: string, tokens: Object[]}}
 */
function normalizeAuth(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    token: typeof source.token === 'string' ? source.token.trim() : '',
    tokens: normalizeTokens(source.tokens),
  };
}

/**
 * 规范化访问令牌列表：只保留结构完整的记录；配置里不会出现令牌明文
 * @param {*} raw 原始配置
 * @returns {Object[]}
 */
function normalizeTokens(raw) {
  const tokens = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const id = text(item && item.id);
    const hash = text(item && item.hash);
    const cookie = text(item && item.cookie);
    if (!id || !HEX64_RE.test(hash) || !HEX64_RE.test(cookie)) {
      console.warn('[config] 已忽略结构不完整的访问令牌记录（缺少 id/hash/cookie）');
      continue;
    }
    tokens.push({
      id,
      name: (text(item.name) || '未命名').slice(0, LIMITS.TOKEN_NAME_MAX),
      prefix: text(item.prefix),
      hash,
      cookie,
      enabled: item.enabled !== false,
      ttlDays: toInteger(item.ttlDays, 0, 0, AUTH.TTL_MAX_DAYS, '登录有效期'),
      createdAt: text(item.createdAt),
    });
  }
  return tokens;
}

/**
 * 规范化 CORS 白名单：只接受 http/https 来源或 "*"，非法项跳过并告警
 * @param {*} raw 原始配置
 * @returns {{origins: string[]}}
 */
function normalizeCors(raw) {
  const origins = [];
  for (const item of Array.isArray(raw && raw.origins) ? raw.origins : []) {
    const value = text(item);
    if (!value) continue;
    if (value === '*') {
      origins.push('*');
      continue;
    }
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('协议必须是 http/https');
      origins.push(url.origin); // 统一成 协议://主机:端口 的形式
    } catch (e) {
      console.warn(`[config] 已忽略非法的 CORS 来源「${value}」: ${e.message}`);
    }
  }
  return { origins: [...new Set(origins)] };
}

/** 十六进制 sha256 摘要 */
const HEX64_RE = /^[0-9a-f]{64}$/i;

/**
 * 规范化 API Key 列表：只保留结构完整的记录；配置里不会出现密钥明文
 * @param {*} raw 原始配置
 * @returns {{keys: Object[]}}
 */
function normalizeApiKeys(raw) {
  const keys = [];
  for (const item of Array.isArray(raw && raw.keys) ? raw.keys : []) {
    const id = text(item && item.id);
    const hash = text(item && item.hash);
    const cookie = text(item && item.cookie);
    if (!id || !HEX64_RE.test(hash) || !HEX64_RE.test(cookie)) {
      console.warn('[config] 已忽略结构不完整的 API Key 记录（缺少 id/hash/cookie）');
      continue;
    }
    keys.push({
      id,
      name: (text(item.name) || '未命名').slice(0, LIMITS.API_KEY_NAME_MAX),
      prefix: text(item.prefix),
      hash,
      cookie,
      enabled: item.enabled !== false,
      createdAt: text(item.createdAt),
    });
  }
  return { keys };
}

/**
 * 规范化单条服务配置：补默认值、校验必填项与取值范围
 * @param {Object} input 原始配置
 * @returns {Object} 规范化后的配置
 * @throws {ApiError} 配置不合法时抛出 400
 */
function normalizeService(input) {
  if (!input || typeof input !== 'object') throw ApiError.badRequest('服务配置格式不正确');

  const id = text(input.id);
  if (!ID_RE.test(id)) throw ApiError.badRequest('服务 id 只能包含字母、数字、-、_，长度 1-64');

  const rawType = input.type;
  if (rawType !== undefined && rawType !== null && rawType !== '' && !SERVICE_TYPES.includes(rawType)) {
    throw ApiError.badRequest('配置类型只能是 service 或 command');
  }
  const type = rawType === TYPE_COMMAND ? TYPE_COMMAND : TYPE_SERVICE;

  const name = text(input.name);
  const cwd = text(input.cwd);
  const command = text(input.command);
  if (!name || !cwd || !command) throw ApiError.badRequest('配置不完整：id/name/cwd/command 必填');

  const port = toInteger(input.port, null, LIMITS.PORT_MIN, LIMITS.PORT_MAX, '端口');
  const order = toInteger(input.order, 0, 0, LIMITS.ORDER_MAX, '启动顺序');
  const delay = toInteger(input.delay, 0, 0, LIMITS.DELAY_MAX_SECONDS, '启动延迟');

  // 日志目录必须是绝对路径：相对路径会随管理页面的启动位置变化，容易写错位置
  const logDir = text(input.logDir);
  if (logDir && !path.isAbsolute(logDir)) throw ApiError.badRequest('日志目录必须是绝对路径，如 D:\\Logs\\my-service');

  // 日志文件名只是一个文件名，不能带路径，否则会与日志目录的设置相互冲突
  const logFile = text(input.logFile);
  if (logFile && !isValidLogFileName(logFile)) {
    throw ApiError.badRequest('日志文件名只能是文件名：不能包含路径或特殊字符 \\ / : * ? " < > |，也不能以点开头或结尾');
  }

  return {
    id,
    type,
    name,
    cwd,
    command,
    // 命令任务一次性执行，没有端口与停止命令的概念
    port: type === TYPE_COMMAND ? null : port,
    stopCommand: type === TYPE_COMMAND ? null : text(input.stopCommand) || null,
    order,
    delay,
    logDir: logDir || null,
    logFile: logFile || null,
  };
}

/** 规范化整份配置；无法识别的服务条目跳过并告警，不影响其余服务。其余顶层字段原样保留 */
function normalizeConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  const services = [];
  for (const item of Array.isArray(cfg.services) ? cfg.services : []) {
    try {
      services.push(normalizeService(item));
    } catch (e) {
      console.warn(`[config] 已忽略非法服务配置: ${e.message}`);
    }
  }
  return {
    ...cfg,
    services,
    rev: Number.isInteger(cfg.rev) ? cfg.rev : 1,
    auth: normalizeAuth(cfg.auth),
    cors: normalizeCors(cfg.cors),
    apiKeys: normalizeApiKeys(cfg.apiKeys),
  };
}

/** 绕过缓存从磁盘读取；文件不存在时返回空配置，内容损坏时抛错（绝不用空配置覆盖） */
function readFresh() {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return { services: [], rev: 1, auth: { token: '', tokens: [] }, cors: { origins: [] }, apiKeys: { keys: [] } };
    throw new Error(`config.json 读取失败: ${e.message}`);
  }
  return normalizeConfig(raw);
}

/**
 * 读取完整配置（含访问令牌、API Key 与 CORS 白名单），仅供后端内部使用
 * @returns {{rev: number, services: Array, auth: {token: string, tokens: Object[]}, cors: {origins: string[]}, apiKeys: {keys: Object[]}}} 注意：返回的是缓存对象，调用方不得修改
 */
function get() {
  const key = fileKey();
  if (cache.cfg && key !== null && key === cache.key) return cache.cfg;
  const cfg = readFresh();
  cache = { key, cfg };
  return cfg;
}

/** @returns {Object} 可返回给页面的配置（不包含访问令牌、API Key 与 CORS 白名单） */
function getPublic() {
  const { auth, apiKeys, cors, ...rest } = get();
  return rest;
}

/** 让缓存失效（下次 get 重新读盘） */
function invalidate() {
  cache = { key: null, cfg: null };
}

/** 先写临时文件再替换，避免写入过程中崩溃导致配置文件损坏 */
function writeAtomic(cfg) {
  const tmpPath = CONFIG_PATH + TMP_SUFFIX;
  fs.writeFileSync(tmpPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, CONFIG_PATH);
}

/**
 * 修改配置：始终基于磁盘最新内容，修改完成后版本号 +1 并原子写入
 * @param {(draft: Object) => any} mutator 同步执行的修改函数，返回值原样透出
 * @returns {{cfg: Object, result: any}} 保存后的配置与修改函数的返回值
 */
function update(mutator) {
  const draft = readFresh();
  const result = mutator(draft);
  draft.rev = (Number.isInteger(draft.rev) ? draft.rev : 0) + 1;
  writeAtomic(draft);
  cache = { key: fileKey(), cfg: draft };
  return { cfg: draft, result };
}

/**
 * 校验版本号：与磁盘不一致说明页面持有的是旧配置，拒绝写入
 * @param {{rev: number}} cfg 磁盘上的最新配置
 * @param {number} [expected] 调用方提交的版本号
 * @throws {ApiError} 409，并附带最新配置
 */
function assertRevision(cfg, expected) {
  if (expected == null) return;
  if (expected !== cfg.rev) {
    throw ApiError.conflict('配置已被外部修改，请基于最新配置重试', { rev: cfg.rev, services: cfg.services });
  }
}

module.exports = {
  TYPE_SERVICE,
  TYPE_COMMAND,
  normalizeService,
  get,
  getPublic,
  invalidate,
  update,
  assertRevision,
};
