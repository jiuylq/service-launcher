import { computed, ref } from 'vue';
import { defineStore } from 'pinia';

export type Theme = 'dark' | 'light';

const THEME_KEY = 'theme';

/** 读取上次记忆的主题（默认黑夜） */
export function readStoredTheme(): Theme {
  return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
}

/**
 * 应用主题到 DOM：切换 body.light 并记忆到 localStorage
 * 不依赖 Pinia，可在挂载前调用，避免首屏闪烁
 * @param t 目标主题
 */
export function applyThemeDom(t: Theme): void {
  document.body.classList.toggle('light', t === 'light');
  localStorage.setItem(THEME_KEY, t);
}

/** 挂载前初始化主题（在 createApp 之前调用） */
export function initTheme(): void {
  applyThemeDom(readStoredTheme());
}

/** 主题状态与切换 */
export const useThemeStore = defineStore('theme', () => {
  const theme = ref<Theme>(readStoredTheme());
  const isDark = computed(() => theme.value === 'dark');

  /** 切换主题并同步 DOM */
  function setTheme(t: Theme): void {
    theme.value = t;
    applyThemeDom(t);
  }

  /** 在黑夜 / 白天之间切换 */
  function toggle(): void {
    setTheme(isDark.value ? 'light' : 'dark');
  }

  return { theme, isDark, setTheme, toggle };
});
