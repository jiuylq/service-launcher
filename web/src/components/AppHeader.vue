<script setup lang="ts">
import { computed } from 'vue';
import { theme, toggleTheme } from '../composables/useTheme';
import { useLauncher } from '../composables/useLauncher';

const emit = defineEmits<{ (e: 'add'): void }>();

const { refreshing, refreshStatus } = useLauncher();

const themeIcon = computed(() => (theme.value === 'light' ? '🌙' : '☀️'));
const themeTitle = computed(() => (theme.value === 'light' ? '切换到黑夜模式' : '切换到白天模式'));

function onRefresh() {
  if (refreshing.value) return;
  refreshStatus();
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
      <button class="btn btn-sm" :title="themeTitle" style="padding: 5px 10px" @click="toggleTheme">
        {{ themeIcon }}
      </button>
      <button class="btn btn-sm" title="重新探测所有端口状态" :disabled="refreshing" @click="onRefresh">
        {{ refreshing ? '⏳ 检测中...' : '🔄 刷新状态' }}
      </button>
      <button class="btn btn-sm" @click="emit('add')">➕ 新增服务</button>
    </div>
  </div>
</template>
