'use strict';

const fs = require('fs');
const { CONFIG_PATH } = require('../config/constants');
const { ApiError } = require('../utils/errors.js');

const TYPE_SERVICE = 'service';
const TYPE_COMMAND = 'command';
const SERVICE_TYPES = [TYPE_SERVICE, TYPE_COMMAND];
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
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

  let port = null;
  if (input.port !== undefined && input.port !== null && input.port !== '') {
    port = Number(input.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw ApiError.badRequest('端口必须是 1-65535 的整数');
  }

  // 命令任务一次性执行，没有端口与停止命令的概念
  return {
    id,
    type,
    name,
    cwd,
    command,
    port: type === TYPE_COMMAND ? null : port,
    stopCommand: type === TYPE_COMMAND ? null : text(input.stopCommand) || null,
  };
}

/** 规范化整份配置；无法识别的条目跳过并告警，不影响其余服务 */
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
  return { services, rev: Number.isInteger(cfg.rev) ? cfg.rev : 1 };
}

/** 绕过缓存从磁盘读取；文件不存在时返回空配置，内容损坏时抛错（绝不用空配置覆盖） */
function readFresh() {
  let raw = null;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return { services: [], rev: 1 };
    throw new Error(`config.json 读取失败: ${e.message}`);
  }
  return normalizeConfig(raw);
}

/**
 * 读取配置（带文件指纹缓存：文件未被修改时不会重复读盘解析）
 * @returns {{rev: number, services: Array}} 注意：返回的是缓存对象，调用方不得修改
 */
function get() {
  const key = fileKey();
  if (cache.cfg && key !== null && key === cache.key) return cache.cfg;
  const cfg = readFresh();
  cache = { key, cfg };
  return cfg;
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
 * @param {(draft: {rev: number, services: Array}) => any} mutator 同步执行的修改函数，返回值原样透出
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
  invalidate,
  update,
  assertRevision,
};
