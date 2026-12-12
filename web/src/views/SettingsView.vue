<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { NButton, NInputNumber, NSwitch, NTag } from 'naive-ui';
import { useLauncherStore } from '../stores/launcher';
import { useSettingsStore } from '../stores/settings';
import { useThemeStore } from '../stores/theme';
import { toast } from '../stores/toast';

const launcher = useLauncherStore();
const settings = useSettingsStore();
const theme = useThemeStore();

onMounted(() => {
  if (!settings.version) settings.load();
});

const onlineCount = computed(
  () => Object.values(launcher.statuses).filter((s) => s.portLive).length,
);
const retentionDisabled = computed(() => !settings.logging.autoClean);

/** 保留天数为空时回落到默认值，避免把 null 写进配置 */
function onRetentionChange(v: number | null): void {
  settings.logging.retentionDays = v ?? 30;
}

/** 复制路径到剪贴板 */
async function copyPath(text: string, label: string): Promise<void> {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label}已复制`, 'ok');
  } catch (e) {
    toast('复制失败', 'err');
  }
}
</script>

<template>
  <div class="settings">
    <section class="setting-card">
      <header class="setting-head">
        <h3>🧾 日志策略</h3>
        <n-tag size="small" round :type="settings.logging.autoClean ? 'success' : 'default'">
          {{ settings.logging.autoClean ? '自动清理已开启' : '自动清理已关闭' }}
        </n-tag>
      </header>
      <p class="setting-desc">
        日志按「服务 + 启动轮次」分文件保存，每次启动生成独立文件；同一轮运行不限制单文件大小，也不限制文件数量。
      </p>

      <div class="setting-row">
        <div class="setting-label">
          <strong>自动清理旧日志</strong>
          <span>开启后按保留天数删除历史文件，正在写入的文件始终保留</span>
        </div>
        <n-switch v-model:value="settings.logging.autoClean" />
      </div>

      <div class="setting-row">
        <div class="setting-label">
          <strong>保留天数</strong>
          <span>超过该天数的日志会在服务端启动或下次启动服务时删除</span>
        </div>
        <n-input-number
          :value="settings.logging.retentionDays"
          :min="1"
          :max="3650"
          :disabled="retentionDisabled"
          style="width: 130px"
          @update:value="onRetentionChange"
        />
      </div>

      <div class="setting-actions">
        <n-button
          type="primary"
          size="small"
          :disabled="!settings.dirty"
          :loading="settings.saving"
          @click="settings.save()"
        >
          保存设置
        </n-button>
        <n-button size="small" quaternary :disabled="!settings.dirty" @click="settings.reset()">
          还原
        </n-button>
        <span v-if="settings.dirty" class="dirty-hint">有未保存的改动</span>
      </div>
    </section>

    <section class="setting-card">
      <header class="setting-head">
        <h3>📁 存储位置</h3>
      </header>
      <div class="path-row">
        <span class="path-key">配置文件</span>
        <code class="path-value" :title="settings.paths.configPath">
          {{ settings.paths.configPath || '—' }}
        </code>
        <n-button size="tiny" quaternary @click="copyPath(settings.paths.configPath, '配置路径')">
          复制
        </n-button>
      </div>
      <div class="path-row">
        <span class="path-key">日志目录</span>
        <code class="path-value" :title="settings.paths.logDir">
          {{ settings.paths.logDir || '—' }}
        </code>
        <n-button size="tiny" quaternary @click="copyPath(settings.paths.logDir, '日志路径')">
          复制
        </n-button>
      </div>
      <p class="setting-desc">
        配置与日志仍保存在项目根目录，直接编辑 config.json 也会被页面自动同步。
      </p>
    </section>

    <section class="setting-card">
      <header class="setting-head">
        <h3>🎨 外观</h3>
      </header>
      <div class="theme-options">
        <button
          class="theme-option"
          :class="{ active: theme.isDark }"
          @click="theme.setTheme('dark')"
        >
          🌙 暗色
        </button>
        <button
          class="theme-option"
          :class="{ active: !theme.isDark }"
          @click="theme.setTheme('light')"
        >
          ☀️ 亮色
        </button>
      </div>
      <p class="setting-desc">主题会记忆到浏览器，下次打开保持上次选择。</p>
    </section>

    <section class="setting-card">
      <header class="setting-head">
        <h3>📊 运行概况</h3>
      </header>
      <div class="stat-grid">
        <div class="stat">
          <span class="stat-v">{{ launcher.services.length }}</span>
          <span class="stat-k">服务配置</span>
        </div>
        <div class="stat">
          <span class="stat-v">{{ onlineCount }}</span>
          <span class="stat-k">端口在线</span>
        </div>
        <div class="stat">
          <span class="stat-v">{{ launcher.configRev }}</span>
          <span class="stat-k">配置版本 rev</span>
        </div>
        <div class="stat">
          <span class="stat-v">{{ settings.version || '—' }}</span>
          <span class="stat-k">版本</span>
        </div>
      </div>
      <p class="setting-desc">
        前端 Vue 3 + Vue Router + Pinia + Naive UI · 后端 Express + SSE 实时日志
      </p>
    </section>
  </div>
</template>
