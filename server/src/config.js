/**
 * config.json 读写与配置变更日志
 * rev 为配置版本号，用于保存冲突检测（防止旧页面数据覆盖新配置）。
 */
const fs = require('fs');
const { CONFIG_PATH } = require('./paths');
const { pushLog } = require('./log-store');

/** 配置字段中文名（用于日志展示变更明细） */
const CFG_FIELD_LABELS = { type: '类型', name: '名称', cwd: '目录', command: '启动命令', port: '端口', stopCommand: '停止命令' };

/** 日志策略默认值（与 log-store 的读取逻辑保持一致） */
const DEFAULT_LOGGING = { autoClean: false, retentionDays: 30 };

/**
 * 规范化日志策略：字段缺失或非法时回落默认值
 * @param {*} raw config.json 中的 logging 字段
 * @returns {{autoClean: boolean, retentionDays: number}}
 */
function normalizeLogging(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const days = Number(src.retentionDays);
  return {
    autoClean: src.autoClean === true,
    retentionDays: Number.isFinite(days) && days > 0
      ? Math.min(3650, Math.round(days))
      : DEFAULT_LOGGING.retentionDays,
  };
}

/**
 * 读取 config.json（不存在时返回空配置）
 * @returns {{rev: number, services: Array}} 服务配置列表
 */
function loadConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (!Array.isArray(cfg.services)) cfg.services = [];
    if (typeof cfg.rev !== 'number') cfg.rev = 1;
    return cfg;
  } catch (e) {
    return { rev: 1, services: [] };
  }
}

/**
 * 保存 config.json
 * @param {Object} cfg 完整配置对象
 */
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

/**
 * 配置字段显示值（空值统一显示为 (空)；type 字段显示中文名）
 * @param {*} v 字段值
 * @param {string} [k] 字段名（用于 type 特殊映射）
 * @returns {string}
 */
function cfgVal(v, k) {
  if (k === 'type') return v === 'command' ? '执行命令' : '服务';
  return v === null || v === undefined || v === '' ? '(空)' : String(v);
}

/**
 * 把配置变更明细逐字段写入服务日志（旧值 → 新值；新增服务则列出全部字段）
 * @param {Object|null} oldSvc 修改前的配置（null 表示新增服务）
 * @param {Object} newSvc 修改后的配置
 */
function logConfigChange(oldSvc, newSvc) {
  if (!oldSvc) {
    pushLog(newSvc.id, 'system', `⚙️ 新增服务配置「${newSvc.name}」:`);
    for (const k of Object.keys(CFG_FIELD_LABELS)) {
      pushLog(newSvc.id, 'system', `   • ${CFG_FIELD_LABELS[k]}: ${cfgVal(newSvc[k], k)}`);
    }
    return;
  }
  const changes = [];
  for (const k of Object.keys(CFG_FIELD_LABELS)) {
    if (cfgVal(oldSvc[k], k) !== cfgVal(newSvc[k], k)) {
      changes.push(`   • ${CFG_FIELD_LABELS[k]}: ${cfgVal(oldSvc[k], k)} → ${cfgVal(newSvc[k], k)}`);
    }
  }
  if (!changes.length) {
    pushLog(newSvc.id, 'system', '⚙️ 配置已保存（内容无实际变更）');
    return;
  }
  pushLog(newSvc.id, 'system', `⚙️ 配置更新「${newSvc.name}」，变更 ${changes.length} 项:`);
  for (const c of changes) pushLog(newSvc.id, 'system', c);
}

module.exports = { loadConfig, saveConfig, cfgVal, logConfigChange, CFG_FIELD_LABELS, DEFAULT_LOGGING, normalizeLogging };
