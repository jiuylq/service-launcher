<script setup lang="ts">
import { computed } from 'vue';
import { useLauncherStore } from '../stores/launcher';
import { useThemeStore } from '../stores/theme';
import { useUiStore } from '../stores/ui';

const launcher = useLauncherStore();
const theme = useThemeStore();
const ui = useUiStore();

const themeIcon = computed(() => (theme.isDark ? '☀️' : '🌙'));
const themeTitle = computed(() => (theme.isDark ? '切换到白天模式' : '切换到黑夜模式'));

function onRefresh() {
  if (launcher.refreshing) return;
  launcher.refreshStatus();
}
</script>

<template>
  <div class="header">
    <div class="logo-wrap">
      <div class="logo-badge">⚡</div>
      <div class="title">
        <h1>Service <span>Launcher</span></h1>
        <div class="sub">Windows 服务启动管理 · 勾选即启 · 实时日志</div>
      </div>
    </div>
    <div class="header-actions">
      <button class="btn btn-sm" :title="themeTitle" style="padding: 5px 10px" @click="theme.toggle()">
        {{ themeIcon }}
      </button>
      <button
        class="btn btn-sm"
        title="重新探测所有端口状态"
        :disabled="launcher.refreshing"
        @click="onRefresh"
      >
        {{ launcher.refreshing ? '⏳ 检测中...' : '🔄 刷新状态' }}
      </button>
      <button class="btn btn-sm" @click="ui.openDrawer()">➕ 新增服务</button>
    </div>
  </div>
</template>
