import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { ServiceConfig } from '../types';
import { useLauncherStore } from './launcher';
import { toast } from './toast';

/**
 * 全局 UI 状态：新增抽屉、编辑弹窗
 * 与具体页面解耦，任何页面/组件都能触发
 */
export const useUiStore = defineStore('ui', () => {
  const drawerOpen = ref(false);
  const modalOpen = ref(false);
  const editing = ref<ServiceConfig | null>(null);

  /** 打开「新增服务」抽屉 */
  function openDrawer(): void {
    drawerOpen.value = true;
  }

  /**
   * 打开编辑弹窗：先同步最新配置（防止覆盖外部修改），再填充当前服务配置
   * @param id 服务 id
   */
  async function openEdit(id: string): Promise<void> {
    const launcher = useLauncherStore();
    try {
      await launcher.reloadConfig();
    } catch (e) {
      // 加载失败仍用内存数据
    }
    const svc = launcher.services.find((s) => s.id === id);
    if (!svc) {
      toast('服务不存在（可能已被删除）', 'err');
      return;
    }
    editing.value = { ...svc };
    modalOpen.value = true;
  }

  return { drawerOpen, modalOpen, editing, openDrawer, openEdit };
});
