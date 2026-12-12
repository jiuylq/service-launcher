import { $ } from '../core/dom.js';
import { createSelect } from './cselect.js';

const COMMAND_TYPE = 'command';
const TEXT_FIELDS = ['name', 'cwd', 'command', 'port', 'stopCommand'];

/**
 * 服务配置表单：新增抽屉与编辑弹窗共用同一套字段读取、校验与类型联动逻辑。
 * 结构约定：根元素内的字段通过 data-field 标记，端口/停止命令的分组通过 data-field-group 标记。
 * @param {HTMLElement} formRoot 表单根元素（.service-form）
 */
export function createServiceForm(formRoot) {
  const inputs = Object.fromEntries(TEXT_FIELDS.map((field) => [field, $(`[data-field="${field}"]`, formRoot)]));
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
    return '';
  }

  return {
    validate,

    /** @returns {{type: string, name: string, cwd: string, command: string, port: number|null, stopCommand: string|null}} 表单当前值 */
    read() {
      const type = typeSelect.value;
      const trim = (field) => inputs[field].value.trim();
      const portText = trim('port');
      return {
        type,
        name: trim('name'),
        cwd: trim('cwd'),
        command: trim('command'),
        port: type === COMMAND_TYPE || !portText ? null : Number(portText),
        stopCommand: type === COMMAND_TYPE ? null : trim('stopCommand') || null,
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
      typeSelect.set(svc.type === COMMAND_TYPE ? COMMAND_TYPE : 'service');
    },

    /** 清空表单并恢复为「服务」类型 */
    reset() {
      for (const field of TEXT_FIELDS) inputs[field].value = '';
      typeSelect.set('service');
    },
  };
}
