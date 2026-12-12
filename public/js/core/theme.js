import { storage } from './storage.js';

const THEME_KEY = 'theme';

/**
 * 初始化白天/黑夜主题：优先取上次记忆，默认黑夜
 * @param {HTMLButtonElement} button 主题切换按钮
 */
export function initTheme(button) {
  const apply = (theme) => {
    const light = theme === 'light';
    document.body.classList.toggle('light', light);
    button.textContent = light ? '🌙' : '☀️';
    button.title = light ? '切换到黑夜模式' : '切换到白天模式';
    storage.set(THEME_KEY, theme);
  };

  button.addEventListener('click', () => {
    apply(document.body.classList.contains('light') ? 'dark' : 'light');
  });
  apply(storage.get(THEME_KEY) === 'light' ? 'light' : 'dark');
}
