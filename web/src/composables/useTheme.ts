import { ref } from 'vue';

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'theme';

/** 当前主题 */
export const theme = ref<Theme>('dark');

/**
 * 应用主题：切换 body.light 类并记忆到 localStorage
 * @param t 目标主题
 */
export function applyTheme(t: Theme): void {
  theme.value = t;
  document.body.classList.toggle('light', t === 'light');
  localStorage.setItem(STORAGE_KEY, t);
}

/** 初始化主题：优先取上次记忆，默认黑夜（在应用挂载前调用，避免闪烁） */
export function initTheme(): void {
  applyTheme(localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark');
}

/** 切换白天/黑夜 */
export function toggleTheme(): void {
  applyTheme(theme.value === 'light' ? 'dark' : 'light');
}
