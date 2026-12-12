import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { api } from '../api';
import type { LauncherSettings, LoggingSettings } from '../types';
import { toast } from './toast';

/** 日志策略默认值（与后端 config.js / log-store.js 保持一致） */
export const DEFAULT_LOGGING: LoggingSettings = { autoClean: false, retentionDays: 30 };

/**
 * 设置页状态：日志策略、存储路径
 * 保存后以服务端返回值为准，避免本地与配置文件不一致
 */
export const useSettingsStore = defineStore('settings', () => {
  const logging = ref<LoggingSettings>({ ...DEFAULT_LOGGING });
  const saved = ref<LoggingSettings>({ ...DEFAULT_LOGGING });
  const paths = ref<LauncherSettings['paths']>({ configPath: '', logDir: '' });
  const version = ref('');
  const loading = ref(false);
  const saving = ref(false);

  /** 是否有未保存的改动 */
  const dirty = computed(
    () =>
      logging.value.autoClean !== saved.value.autoClean ||
      logging.value.retentionDays !== saved.value.retentionDays,
  );

  /** 用服务端数据填充表单 */
  function apply(data: LauncherSettings): void {
    logging.value = { ...DEFAULT_LOGGING, ...data.logging };
    saved.value = { ...logging.value };
    paths.value = data.paths;
    version.value = data.version;
  }

  /** 加载设置 */
  async function load(): Promise<void> {
    loading.value = true;
    try {
      apply(await api.getSettings());
    } catch (e) {
      toast(e instanceof Error ? e.message : '设置加载失败', 'err');
    } finally {
      loading.value = false;
    }
  }

  /** 保存日志策略 */
  async function save(): Promise<void> {
    if (saving.value) return;
    saving.value = true;
    try {
      const data = await api.saveSettings({
        autoClean: logging.value.autoClean,
        retentionDays: Math.min(3650, Math.max(1, Math.round(logging.value.retentionDays || 30))),
      });
      apply(data);
      toast('设置已保存', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : '保存失败', 'err');
    } finally {
      saving.value = false;
    }
  }

  /** 放弃改动，恢复为已保存的值 */
  function reset(): void {
    logging.value = { ...saved.value };
  }

  return { logging, saved, paths, version, loading, saving, dirty, load, save, reset };
});
