import { $ } from '../core/dom.js';
import { createSelect } from './cselect.js';

const COMMAND_TYPE = 'command';
const TEXT_FIELDS = ['name', 'cwd', 'command', 'port', 'stopCommand', 'logDir', 'logFile'];
const NUMBER_FIELDS = ['order', 'delay'];
const ORDER_MAX = 9999;
const DELAY_MAX_SECONDS = 3600;
/** Windows 绝对路径：盘符路径（D:\x）或 UNC 路径（\\server\share） */
const ABSOLUTE_PATH_RE = /^([A-Za-z]:[\\/]|\\\\)/;
/** Windows 文件名禁用字符（路径分隔符等） */
const FILE_NAME_UNSAFE_RE = /[\\/:*?"<>|]/;
/** 文件名不能以点开头或结尾 */
const FILE_NAME_EDGE_RE = /^\.|\.$/;

/**
 * 服务配置表单：新增抽屉与编辑弹窗共用同一套字段读取、校验与类型联动逻辑。
 * 结构约定：根元素内的字段通过 data-field 标记，端口/停止命令的分组通过 data-field-group 标记。
 * @param {HTMLElement} formRoot 表单根元素（.service-form）
 */
export function createServiceForm(formRoot) {
  const inputs = Object.fromEntries([...TEXT_FIELDS, ...NUMBER_FIELDS].map((field) => [field, $(`[data-field="${field}"]`, formRoot)]));
  const portGroup = $('[data-field-group="port"]', formRoot);
  const stopCommandGroup = $('[data-field-group="stopCommand"]', formRoot);

  /** 命令任务是一次性执行，没有端口与停止命令 */
  function syncTypeFields(type) {
    const hidden = type === COMMAND_TYPE;
    portGroup.hidden = hidden;
    stopCommandGroup.hidden = hidden;
  }

  const typeSelect = createSelect($('[data-field="type"]', formRoot), { onChange: syncTypeFields });

  /** @returns {string} 校验错误文案；通过时返回空串 */
  function validate(value) {
    if (!value.name || !value.cwd || !value.command) return '名称、目录、命令为必填项';
    if (value.port !== null && (!Number.isInteger(value.port) || value.port < 1 || value.port > 65535)) {
      return '端口必须是 1-65535 的整数';
    }
    if (!Number.isInteger(value.order) || value.order < 0 || value.order > ORDER_MAX) return `启动顺序必须是 0-${ORDER_MAX} 的整数`;
    if (!Number.isInteger(value.delay) || value.delay < 0 || value.delay > DELAY_MAX_SECONDS) return `启动延迟必须是 0-${DELAY_MAX_SECONDS} 的整数（秒）`;
    if (value.logDir && !ABSOLUTE_PATH_RE.test(value.logDir)) return '日志目录必须是绝对路径，如 D:\\Logs\\my-service';
    if (value.logFile && (FILE_NAME_UNSAFE_RE.test(value.logFile) || FILE_NAME_EDGE_RE.test(value.logFile))) {
      return '日志文件名只能是文件名：不能包含路径或特殊字符 \\ / : * ? " < > |，也不能以点开头或结尾';
    }
    return '';
  }

  return {
    validate,

    /** @returns {Object} 表单当前值（字段名与 config.json 中的服务配置一致） */
    read() {
      const type = typeSelect.value;
      const trim = (field) => inputs[field].value.trim();
      const integer = (field) => (trim(field) === '' ? 0 : Number(trim(field)));
      const portText = trim('port');
      return {
        type,
        name: trim('name'),
        cwd: trim('cwd'),
        command: trim('command'),
        port: type === COMMAND_TYPE || !portText ? null : Number(portText),
        stopCommand: type === COMMAND_TYPE ? null : trim('stopCommand') || null,
        order: integer('order'),
        delay: integer('delay'),
        logDir: trim('logDir') || null,
        logFile: trim('logFile') || null,
      };
    },

    /**
     * 用服务配置填充表单
     * @param {Object} svc 服务配置
     */
    fill(svc) {
      inputs.name.value = svc.name || '';
      inputs.cwd.value = svc.cwd || '';
      inputs.command.value = svc.command || '';
      inputs.port.value = svc.port || '';
      inputs.stopCommand.value = svc.stopCommand || '';
      inputs.logDir.value = svc.logDir || '';
      inputs.logFile.value = svc.logFile || '';
      for (const field of NUMBER_FIELDS) inputs[field].value = svc[field] || 0;
      typeSelect.set(svc.type === COMMAND_TYPE ? COMMAND_TYPE : 'service');
    },

    /** 清空表单并恢复为「服务」类型 */
    reset() {
      for (const field of TEXT_FIELDS) inputs[field].value = '';
      for (const field of NUMBER_FIELDS) inputs[field].value = '';
      typeSelect.set('service');
    },
  };
}
