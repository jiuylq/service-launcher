import { reactive } from 'vue';
import { defineStore } from 'pinia';

export type ToastKind = 'ok' | 'warn' | 'err';

export interface ToastItem {
  id: number;
  msg: string;
  kind: ToastKind;
  leaving: boolean;
}

/** 全局提示队列 */
export const useToastStore = defineStore('toast', () => {
  const items = reactive<ToastItem[]>([]);
  let seq = 0;

  /**
   * 弹出提示
   * @param msg 提示文案
   * @param kind 类型
   */
  function push(msg: string, kind: ToastKind = 'ok'): void {
    const item: ToastItem = { id: ++seq, msg, kind, leaving: false };
    items.push(item);
    window.setTimeout(() => {
      item.leaving = true;
      window.setTimeout(() => {
        const i = items.findIndex((t) => t.id === item.id);
        if (i >= 0) items.splice(i, 1);
      }, 350);
    }, 3200);
  }

  return { items, push };
});

/**
 * 在组件之外也能调用的提示入口
 * @param msg 提示文案
 * @param kind 类型
 */
export function toast(msg: string, kind: ToastKind = 'ok'): void {
  useToastStore().push(msg, kind);
}
