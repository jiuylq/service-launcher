<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { NConfigProvider, NDialogProvider, darkTheme, dateZhCN, zhCN } from 'naive-ui';
import type { GlobalThemeOverrides } from 'naive-ui';
import DefaultLayout from './layouts/DefaultLayout.vue';
import ToastHost from './components/ToastHost.vue';
import { useLauncherStore } from './stores/launcher';
import { useThemeStore } from './stores/theme';

const themeStore = useThemeStore();
const launcher = useLauncherStore();

const theme = computed(() => (themeStore.isDark ? darkTheme : null));

/** 把 Naive UI 的主色 / 圆角对齐现有配色，避免新增组件与旧界面割裂 */
const themeOverrides = computed<GlobalThemeOverrides>(() => ({
  common: {
    primaryColor: themeStore.isDark ? '#6c8cff' : '#4f6ef7',
    primaryColorHover: themeStore.isDark ? '#8ea2ff' : '#6b86f9',
    primaryColorPressed: themeStore.isDark ? '#5a78e6' : '#3f5ae0',
    primaryColorSuppl: themeStore.isDark ? '#6c8cff' : '#4f6ef7',
    infoColor: themeStore.isDark ? '#22d3ee' : '#0891b2',
    successColor: themeStore.isDark ? '#34d399' : '#059669',
    warningColor: themeStore.isDark ? '#fbbf24' : '#d97706',
    errorColor: themeStore.isDark ? '#f87171' : '#dc2626',
    borderRadius: '8px',
    fontFamily: 'inherit',
    popoverColor: themeStore.isDark ? '#151b2b' : '#ffffff',
    cardColor: themeStore.isDark ? '#141a28' : '#ffffff',
    modalColor: themeStore.isDark ? '#141a28' : '#ffffff',
  },
}));

// 应用启动即完成初始化，切换页面不会中断 SSE 与日志缓冲
onMounted(() => {
  launcher.initLauncher();
});
</script>

<template>
  <n-config-provider
    :theme="theme"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
    class="root-provider"
  >
    <n-dialog-provider>
      <div class="bg-orbs"></div>
      <DefaultLayout />
      <ToastHost />
    </n-dialog-provider>
  </n-config-provider>
</template>
