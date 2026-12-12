import type { ServiceConfig, ServiceStatus } from '../types';

/**
 * 是否命令任务（一次性执行，不按端口探活）
 * @param svc 服务配置
 */
export function isCommand(svc: ServiceConfig | undefined | null): boolean {
  return (svc?.type || 'service') === 'command';
}

/** 秒级时间字符串 HH:mm:ss */
export function formatTime(ts?: number): string {
  return new Date(ts ?? Date.now()).toTimeString().slice(0, 8);
}

/**
 * 状态文案（含启动中动画提示；命令任务与服务的文案不同）
 * @param st 运行状态
 * @param isCmd 是否命令任务
 */
export function statusLabel(st: { status: ServiceStatus } | undefined, isCmd: boolean): string {
  const map = isCmd
    ? {
        idle: '未执行', checking: '准备执行...', starting: '执行中...', running: '执行中',
        already: '执行中', stopping: '停止中...', stopped: '已完成', failed: '执行失败',
      }
    : {
        idle: '未启动', checking: '检查端口中...', starting: '启动中...', running: '运行中',
        already: '运行中（守护/外部）', stopping: '停止中...', stopped: '已停止', failed: '启动失败',
      };
  return (st && map[st.status]) || (st ? st.status : map.idle);
}

/** 状态对应的状态灯颜色类名 */
export const STATUS_TONE: Record<ServiceStatus, 'ok' | 'warn' | 'err' | 'idle'> = {
  idle: 'idle',
  checking: 'warn',
  starting: 'warn',
  running: 'ok',
  already: 'ok',
  stopping: 'warn',
  stopped: 'idle',
  failed: 'err',
};
