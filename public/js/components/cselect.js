import { $, $$ } from '../core/dom.js';

const instances = new Set();

/** 收起除指定实例外的所有下拉 */
function closeOthers(current) {
  for (const instance of instances) {
    if (instance !== current) instance.classList.remove('open');
  }
}

// 点击页面任意位置时收起所有已展开的下拉
document.addEventListener('click', () => closeOthers(null));

/**
 * 自定义下拉组件（自绘弹出列表，摆脱原生 select 的系统样式）
 * 结构约定：根元素为 .cselect，内含 .cselect-btn / .cselect-label / .cselect-opt[data-value]
 * @param {HTMLElement} root 组件根元素
 * @param {{onChange?: (value: string) => void}} [options]
 */
export function createSelect(root, { onChange } = {}) {
  const button = $('.cselect-btn', root);
  const label = $('.cselect-label', root);
  const options = $$('.cselect-opt', root);
  instances.add(root);

  button.addEventListener('click', (event) => {
    event.stopPropagation();
    closeOthers(root);
    root.classList.toggle('open');
  });

  for (const option of options) {
    option.addEventListener('click', (event) => {
      event.stopPropagation();
      set(option.dataset.value);
      root.classList.remove('open');
    });
  }

  /**
   * 设置选中值
   * @param {string} value 选项值
   * @param {{silent?: boolean}} [config] silent 为 true 时不触发 change
   */
  function set(value, { silent = false } = {}) {
    const option = options.find((item) => item.dataset.value === value) || options[0];
    root.dataset.value = option.dataset.value;
    label.textContent = option.textContent;
    for (const item of options) item.classList.toggle('selected', item === option);
    if (!silent) onChange?.(option.dataset.value);
  }

  return {
    get value() {
      return root.dataset.value;
    },
    set,
  };
}
