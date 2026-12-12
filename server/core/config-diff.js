'use strict';

/** 配置字段中文名（用于日志展示变更明细） */
const FIELD_LABELS = {
  type: '类型',
  name: '名称',
  cwd: '目录',
  command: '启动命令',
  port: '端口',
  stopCommand: '停止命令',
  order: '启动顺序',
  delay: '启动延迟(秒)',
  logDir: '日志目录',
  logFile: '日志文件名',
};

/**
 * 配置字段的展示值（空值统一显示为 (空)；type 字段显示中文名）
 * @param {*} value 字段值
 * @param {string} [field] 字段名
 * @returns {string}
 */
function display(value, field) {
  if (field === 'type') return value === 'command' ? '执行命令' : '服务';
  return value === null || value === undefined || value === '' ? '(空)' : String(value);
}

/**
 * 生成配置变更的日志行（旧值 → 新值；新增服务则列出全部字段）
 * @param {Object|null} previous 修改前的配置（null 表示新增服务）
 * @param {Object} next 修改后的配置
 * @returns {string[]}
 */
function describeChange(previous, next) {
  const fields = Object.keys(FIELD_LABELS);
  if (!previous) {
    return [`⚙️ 新增服务配置「${next.name}」:`, ...fields.map((f) => `   • ${FIELD_LABELS[f]}: ${display(next[f], f)}`)];
  }
  const changes = fields
    .filter((f) => display(previous[f], f) !== display(next[f], f))
    .map((f) => `   • ${FIELD_LABELS[f]}: ${display(previous[f], f)} → ${display(next[f], f)}`);
  if (!changes.length) return ['⚙️ 配置已保存（内容无实际变更）'];
  return [`⚙️ 配置更新「${next.name}」，变更 ${changes.length} 项:`, ...changes];
}

/** @returns {string} 服务被删除时写入日志的说明 */
function describeDelete(svc) {
  return `🗑️ 服务「${svc.name}」已从配置中删除 (命令: ${display(svc.command)}, 目录: ${display(svc.cwd)})`;
}

module.exports = { describeChange, describeDelete };
