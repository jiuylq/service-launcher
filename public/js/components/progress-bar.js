import { $ } from '../core/dom.js';

const FINISHED_HIDE_DELAY = 2500;

/**
 * 批量操作进度条
 * @param {HTMLElement} zone 进度条容器（.progress-zone）
 */
export function createProgress(zone) {
  const fill = $('.progress-fill', zone);
  const text = $('.progress-text', zone);
  const percent = $('.progress-pct', zone);
  let hideTimer = null;

  function hide() {
    clearTimeout(hideTimer);
    hideTimer = null;
    zone.classList.remove('visible');
  }

  return {
    /**
     * @param {number} total 总数
     * @param {number} done 已完成数
     * @param {string} label 文案
     * @param {boolean} [finished] 是否全部结束
     */
    show(total, done, label, finished = false) {
      clearTimeout(hideTimer);
      const ratio = total ? Math.round((done / total) * 100) : 0;
      zone.classList.add('visible');
      fill.style.width = ratio + '%';
      percent.textContent = ratio + '%';
      text.textContent = label || `进度 ${done}/${total}`;
      if (finished) hideTimer = setTimeout(hide, FINISHED_HIDE_DELAY);
    },
    hide,
  };
}
