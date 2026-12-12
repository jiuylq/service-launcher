import { $$ } from '../core/dom.js';

const instances = [];

// Esc 关闭最近打开的浮层
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  for (let i = instances.length - 1; i >= 0; i -= 1) {
    if (instances[i].isOpen()) {
      instances[i].close();
      return;
    }
  }
});

/**
 * 浮层（抽屉 / 弹窗）：遮罩与面板通过 open 类控制显隐
 * @param {HTMLElement} mask 遮罩元素
 * @param {HTMLElement} panel 面板元素
 * @param {{onClose?: () => void}} [options] 关闭时的回调
 */
export function createOverlay(mask, panel, { onClose } = {}) {
  const overlay = {
    open() {
      mask.classList.add('open');
      panel.classList.add('open');
    },
    close() {
      if (!mask.classList.contains('open')) return;
      mask.classList.remove('open');
      panel.classList.remove('open');
      onClose?.();
    },
    isOpen() {
      return mask.classList.contains('open');
    },
  };

  instances.push(overlay);
  // 只有直接点击遮罩空白处才关闭：编辑弹窗的面板嵌在遮罩内部，面板上的点击会冒泡到遮罩，不能当作点击遮罩
  mask.addEventListener('click', (event) => {
    if (event.target === mask) overlay.close();
  });
  for (const button of $$('[data-close]', panel)) {
    button.addEventListener('click', () => overlay.close());
  }
  return overlay;
}
