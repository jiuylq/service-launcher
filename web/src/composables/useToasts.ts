import { reactive } from 'vue';

export type ToastKind = 'ok' | 'warn' | 'err';

export interface ToastItem {
  id: number;
  msg: string;
  kind: ToastKind;
  leaving: boolean;
}

/** 全局 toast 队列（组件的挂载点唯一，直接在模块级共享） */
export const toasts = reactive<ToastItem[]>([]);

let seq = 0;

/**
 * 弹出 toast 通知
 * @param msg 提示文案
 * @param kind 类型
 */
export function toast(msg: string, kind: ToastKind = 'ok'): void {
  const item: ToastItem = { id: ++seq, msg, kind, leaving: false };
  toasts.push(item);
  window.setTimeout(() => {
    item.leaving = true;
    window.setTimeout(() => {
      const i = toasts.findIndex((t) => t.id === item.id);
      if (i >= 0) toasts.splice(i, 1);
    }, 350);
  }, 3200);
}
