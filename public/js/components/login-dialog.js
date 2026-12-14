import { apiPost } from '../core/api.js';

/**
 * 访问令牌登录弹窗：提交令牌到后端，成功后由后端下发 HttpOnly Cookie
 * @param {HTMLElement} mask 弹窗遮罩元素（#login-mask）
 */
export function createLoginDialog(mask) {
  const input = mask.querySelector('#login-token');
  const errorEl = mask.querySelector('#login-error');
  const button = mask.querySelector('#btn-login');
  const toggle = mask.querySelector('#login-toggle');
  let resolver = null; // 登录框关闭时兑现的 Promise
  let busy = false;
  let lastMaxAge = 0; // 上次登录成功时的登录态保留秒数（0 表示未启用或未知）

  function setError(message) {
    errorEl.textContent = message;
  }

  /** 切换令牌的显示 / 隐藏 */
  function toggleVisibility() {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.classList.toggle('show', show);
    const label = show ? '隐藏输入内容' : '显示输入内容';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    input.focus(); // 保持焦点在输入框，可以直接继续编辑
  }

  /** 恢复为隐藏令牌的初始状态 */
  function resetVisibility() {
    input.type = 'password';
    toggle.classList.remove('show');
    toggle.title = '显示输入内容';
    toggle.setAttribute('aria-label', '显示输入内容');
  }

  async function submit() {
    if (busy) return;
    const token = input.value.trim();
    if (!token) {
      setError('请输入访问令牌');
      input.focus();
      return;
    }

    busy = true;
    button.disabled = true;
    button.textContent = '验证中...';
    setError('');
    try {
      const result = await apiPost('/api/auth/login', { token });
      lastMaxAge = result && Number.isFinite(result.maxAge) ? result.maxAge : 0;
      close();
    } catch (err) {
      setError((err && err.message) || '登录失败，请重试');
      input.select();
    } finally {
      busy = false;
      button.disabled = false;
      button.textContent = '进入';
    }
  }

  /** 关闭弹窗；仅登录成功后调用 */
  function close() {
    mask.classList.remove('open');
    input.value = '';
    setError('');
    resetVisibility();
    if (resolver) {
      const resolve = resolver;
      resolver = null;
      resolve();
    }
  }

  return {
    isOpen: () => mask.classList.contains('open'),

    /** @returns {number} 上次登录成功的登录态保留秒数（用于安排「到期重新登录」） */
    getLastMaxAge: () => lastMaxAge,

    /**
     * 打开登录框；传入令牌时自动提交（用于 ?token= 直接登录）
     * @param {string} [initialToken]
     * @returns {Promise<void>} 登录成功、弹窗关闭时兑现
     */
    open(initialToken = '') {
      input.value = initialToken;
      setError('');
      resetVisibility();
      mask.classList.add('open');
      const waiting = new Promise((resolve) => { resolver = resolve; });
      if (initialToken) submit();
      else input.focus();
      return waiting;
    },

    /** 绑定回车提交与「显示 / 隐藏输入内容」 */
    bindEvents() {
      button.addEventListener('click', submit);
      toggle.addEventListener('click', toggleVisibility);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') submit();
      });
    },
  };
}
