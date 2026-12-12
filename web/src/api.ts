import type {
  LauncherConfig,
  LauncherMeta,
  LauncherSettings,
  LoggingSettings,
  LogEntry,
  ServiceConfig,
  ServiceRuntime,
} from './types';

/** 后端返回非 2xx 时抛出的错误（携带 status 与响应体，便于处理 409 配置冲突） */
export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(status: number, data: unknown) {
    const msg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${status}`;
    super(msg);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

/**
 * 统一请求封装：解析 JSON，非 2xx 抛 ApiError
 */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

/**
 * POST JSON 请求
 */
function post<T>(url: string, body?: unknown): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

export const api = {
  getConfig: () => request<LauncherConfig>('/api/config'),
  getMeta: () => request<LauncherMeta>('/api/meta'),
  getLogs: (id: string) => request<LogEntry[]>(`/api/logs?id=${encodeURIComponent(id)}`),
  getStatus: () => request<ServiceRuntime[]>('/api/status'),
  saveService: (rev: number, service: ServiceConfig) =>
    post<LauncherConfig>('/api/config/service', { rev, service }),
  deleteService: (rev: number, id: string) =>
    post<LauncherConfig>('/api/config/delete', { rev, id }),
  start: (id: string) => post<{ ok: boolean; status: string }>('/api/start', { id }),
  stop: (id: string) => post<{ ok: boolean }>('/api/stop', { id }),
  startBatch: (ids: string[]) => post<{ ok: boolean }>('/api/start-batch', { ids }),
  getSettings: () => request<LauncherSettings>('/api/settings'),
  saveSettings: (logging: LoggingSettings) =>
    post<LauncherSettings>('/api/settings', { logging }),
};
