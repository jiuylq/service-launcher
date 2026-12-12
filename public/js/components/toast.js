const ICONS = { ok: '✅', warn: '⚠️', err: '❌' };
const DEFAULT_DURATION = 3200;

/**
 * 轻量提示条
 * @param {HTMLElement} container 提示条容器（.toasts）
 */
export function createToast(container) {
  /**
   * @param {string} message 提示文案（按纯文本插入，不做 HTML 解析）
   * @param {'ok'|'warn'|'err'} [kind] 类型
   * @param {number} [duration] 停留时长（毫秒）
   */
  function show(message, kind = 'ok', duration = DEFAULT_DURATION) {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    const icon = document.createElement('span');
    icon.textContent = ICONS[kind] || ICONS.ok;
    const text = document.createElement('span');
    text.textContent = message;
    el.append(icon, text);
    container.appendChild(el);
    setTimeout(() => {
      el.classList.add('out-anim');
      setTimeout(() => el.remove(), 350);
    }, duration);
  }

  return {
    show,
    ok: (message) => show(message, 'ok'),
    warn: (message) => show(message, 'warn'),
    err: (message) => show(message, 'err'),
  };
}
