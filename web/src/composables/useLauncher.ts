import { computed, reactive, ref } from 'vue';
import { api, ApiError } from '../api';
import type {
  DisplayLogEntry,
  LauncherConfig,
  LauncherMeta,
  LogEntry,
  ServiceConfig,
  ServiceRuntime,
  ServiceStatus,
  TypeFilter,
} from '../types';
import { toast } from './useToasts';

/** ================== 全局状态（单例，组件共享） ================== */
const services = ref<ServiceConfig[]>([]); // 服务配置列表
const configRev = ref(0); // 配置版本号，用于保存冲突检测
const statuses = reactive<Record<string, ServiceRuntime>>({}); // id -> 实时状态
const checkedIds = reactive(new Set<string>()); // 已勾选的服务 id
const logs = reactive<Record<string, LogEntry[]>>({ all: [] }); // id -> 日志行数组（含 all 聚合）
const activeTab = ref('all'); // 当前日志 tab
const typeFilter = ref<TypeFilter>('all'); // 卡片类型筛选
const progress = reactive({ visible: false, total: 0, done: 0, pct: 0, text: '' });
const meta = reactive<LauncherMeta>({ configPath: '', logDir: '' });
const refreshing = ref(false); // 「刷新状态」按钮加载中

let initialized = false;
let sse: EventSource | null = null;

const MAX_SERVICE_LOGS = 3000;
const MAX_ALL_LOGS = 5000;

/** ================== 工具 ================== */

/** 是否命令任务 */
export function isCommand(svc: ServiceConfig | undefined | null): boolean {
  return (svc?.type || 'service') === 'command';
}

/** 秒级时间字符串 */
function formatTime(ts?: number): string {
  return new Date(ts ?? Date.now()).toTimeString().slice(0, 8);
}

/**
 * 追加一条日志（内存缓冲，带环形上限）
 */
function appendLog(id: string, stream: LogEntry['stream'], line: string, ts?: number): void {
  const entry: LogEntry = { id, ts: ts ?? Date.now(), stream, line };
  if (!logs[id]) logs[id] = [];
  logs[id].push(entry);
  if (logs[id].length > MAX_SERVICE_LOGS) logs[id].splice(0, logs[id].length - MAX_SERVICE_LOGS);
  logs.all.push(entry);
  if (logs.all.length > MAX_ALL_LOGS) logs.all.splice(0, logs.all.length - MAX_ALL_LOGS);
}

/**
 * 状态文案（含启动中动画提示；命令任务与服务的文案不同）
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

/** 当前状态（不存在时返回 idle 兜底） */
export function runtimeOf(id: string): ServiceRuntime {
  return statuses[id] || { id, status: 'idle', pid: null, port: null, portLive: false };
}

/** ================== 配置 ================== */

/** 应用服务端返回的配置（保存成功 / 409 冲突时统一入口） */
function applyConfig(cfg: LauncherConfig): void {
  services.value = cfg.services || [];
  configRev.value = cfg.rev || 0;
  // 清理已删除服务的勾选/状态/tab，避免残留
  for (const id of [...checkedIds]) {
    if (!services.value.some((s) => s.id === id)) checkedIds.delete(id);
  }
  if (activeTab.value !== 'all' && !services.value.some((s) => s.id === activeTab.value)) {
    activeTab.value = 'all';
  }
}

/** 从服务器重新加载最新配置（配置可能被直接编辑或被另一个页面修改） */
async function reloadConfig(): Promise<LauncherConfig> {
  const cfg = await api.getConfig();
  applyConfig(cfg);
  return cfg;
}

/**
 * 保存单个服务配置；遇到 409 冲突时自动加载最新配置并提示重试
 * @returns 是否保存成功
 */
async function saveService(service: ServiceConfig): Promise<boolean> {
  try {
    const cfg = await api.saveService(configRev.value, service);
    applyConfig(cfg);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      applyConfig(e.data as LauncherConfig);
      toast('配置已被外部修改（如直接编辑过 config.json），已加载最新配置，请重试', 'warn');
      return false;
    }
    toast(e instanceof Error ? e.message : '保存失败', 'err');
    return false;
  }
}

/**
 * 删除单个服务配置；遇到 409 冲突时加载最新配置
 * @returns 是否删除成功
 */
async function deleteService(id: string): Promise<boolean> {
  try {
    const cfg = await api.deleteService(configRev.value, id);
    applyConfig(cfg);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      applyConfig(e.data as LauncherConfig);
      toast('配置已被外部修改，已加载最新配置', 'warn');
      return false;
    }
    toast(e instanceof Error ? e.message : '删除失败', 'err');
    return false;
  }
}

/** ================== 状态 ================== */

/**
 * 拉取所有服务的实时状态（含端口探活）
 * @param silent 静默模式：不弹 toast（用于启停后的自动同步）
 */
async function refreshStatus(silent = false): Promise<void> {
  refreshing.value = !silent;
  try {
    const list = await api.getStatus();
    const seen = new Set<string>();
    for (const s of list) {
      statuses[s.id] = s;
      seen.add(s.id);
    }
    for (const id of Object.keys(statuses)) {
      if (!seen.has(id)) delete statuses[id];
    }
    if (!silent) {
      const running = list.filter((s) => s.portLive).length;
      toast(`状态已刷新：${running}/${list.length} 个服务端口在线`, 'ok');
    }
  } catch (e) {
    if (!silent) toast('状态刷新失败', 'err');
  } finally {
    refreshing.value = false;
  }
}

/** 刷新单个服务状态（端口探活），返回最新状态 */
async function refreshOne(id: string): Promise<ServiceRuntime | null> {
  try {
    const list = await api.getStatus();
    for (const s of list) statuses[s.id] = s;
    return statuses[id] || null;
  } catch (e) {
    toast('状态获取失败', 'err');
    return null;
  }
}

/** ================== 启停 ================== */

/** 启动单个服务 */
async function startService(id: string): Promise<void> {
  try {
    await api.start(id);
    toast('启动指令已下发', 'ok');
  } catch (e) {
    toast('启动失败', 'err');
  }
  window.setTimeout(() => refreshStatus(true), 4500);
}

/** 停止单个服务 */
async function stopService(id: string): Promise<void> {
  try {
    await api.stop(id);
    toast('停止指令已下发', 'ok');
  } catch (e) {
    toast('停止失败', 'err');
  }
  window.setTimeout(() => refreshStatus(true), 5000);
}

/** 展示批量启动进度 */
function showProgress(total: number, done: number, text?: string): void {
  progress.visible = true;
  progress.total = total;
  progress.done = done;
  progress.pct = total ? Math.round((done / total) * 100) : 0;
  progress.text = text || `进度 ${done}/${total}`;
}

/** 批量启动勾选的服务 */
async function startSelected(): Promise<void> {
  const ids = [...checkedIds];
  if (!ids.length) {
    toast('请先勾选要启动的服务', 'warn');
    return;
  }
  showProgress(ids.length, 0, `开始启动 ${ids.length} 个服务...`);
  try {
    await api.startBatch(ids);
  } catch (e) {
    toast('批量启动失败', 'err');
  }
}

/** 停止全部（命令任务是一次性执行，不在停止范围内） */
async function stopAll(): Promise<void> {
  const ids = services.value.filter((s) => !isCommand(s)).map((s) => s.id);
  for (const id of ids) {
    try {
      await api.stop(id);
    } catch (e) {
      // 单个失败不阻断其余服务
    }
  }
  toast('停止指令已全部下发', 'ok');
}

/** 切换勾选 */
function toggleCheck(id: string): void {
  if (checkedIds.has(id)) checkedIds.delete(id);
  else checkedIds.add(id);
}

/** ================== 日志 ================== */

/** 当前 tab 的日志（限制渲染条数，避免超长日志拖慢页面） */
const displayLogs = computed<DisplayLogEntry[]>(() => {
  const list = activeTab.value === 'all' ? logs.all : logs[activeTab.value] || [];
  return list.slice(-800).map((e) => ({
    ts: e.ts ?? 0,
    time: formatTime(e.ts),
    stream: e.stream,
    line: e.line,
  }));
});

/** 当前 tab 的完整日志文本（复制用） */
function currentLogText(): string {
  const list = activeTab.value === 'all' ? logs.all : logs[activeTab.value] || [];
  return list.map((e) => e.line).join('\n');
}

/** 清空当前 tab 的日志 */
function clearLogs(): void {
  if (activeTab.value === 'all') logs.all = [];
  else logs[activeTab.value] = [];
}

/** ================== SSE 实时事件流 ================== */

/** 建立 SSE 连接，处理日志/状态/进度/配置事件 */
function connectSSE(): void {
  if (sse) return;
  sse = new EventSource('/api/events');
  sse.onmessage = (ev) => {
    let d: any;
    try {
      d = JSON.parse(ev.data);
    } catch (e) {
      return;
    }
    if (d.type === 'log') {
      appendLog(d.id, d.stream, d.line, d.ts);
    } else if (d.type === 'status') {
      const st = statuses[d.id] || (statuses[d.id] = { id: d.id, status: 'idle', pid: null, port: null, portLive: false });
      st.status = d.status;
      st.pid = d.pid;
      // 端口在线标记：有 PID 视为在线；停止/失败/未启动时端口必然不再在线
      if (d.pid) st.portLive = true;
      else if (['stopped', 'failed', 'idle'].includes(d.status)) st.portLive = false;
    } else if (d.type === 'progress') {
      showProgress(d.total, d.done, d.text);
      if (d.finished) toast(d.text, 'ok');
    } else if (d.type === 'init') {
      for (const [id, st] of Object.entries(d.statuses as Record<string, { status: ServiceStatus; pid: number | null }>)) {
        const cur = statuses[id] || (statuses[id] = { id, status: 'idle', pid: null, port: null, portLive: false });
        cur.status = st.status;
        cur.pid = st.pid;
      }
    } else if (d.type === 'config-saved') {
      // 另一个页面/标签保存了配置，同步最新配置
      reloadConfig().catch(() => {});
    }
  };
  sse.onerror = () => {
    // 自动重连由浏览器处理
  };
}

/** ================== 初始化 ================== */

/** 初始化：加载配置 → 回放本轮日志 → 连接 SSE → 拉取状态 → 元信息 */
async function initLauncher(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    const cfg = await api.getConfig();
    applyConfig(cfg);
    // 回放：拉取各服务当前这一轮运行的日志（服务重启后后端缓冲已清空，只会拿到本轮日志）
    const all: LogEntry[] = [];
    for (const svc of services.value) {
      try {
        const list = await api.getLogs(svc.id);
        logs[svc.id] = list.map((e) => ({ id: svc.id, ts: e.ts, stream: e.stream, line: e.line }));
        all.push(...logs[svc.id]);
      } catch (e) {
        // 单个服务日志缺失不影响整体
      }
    }
    logs.all = all.slice(-MAX_ALL_LOGS);
    connectSSE();
    await refreshStatus();
    try {
      const m = await api.getMeta();
      meta.configPath = m.configPath;
      meta.logDir = m.logDir;
    } catch (e) {
      // 忽略
    }
  } catch (e) {
    toast(e instanceof Error ? e.message : '初始化失败', 'err');
  }
}

/** 组件中统一通过该入口访问共享状态与操作 */
export function useLauncher() {
  return {
    // state
    services,
    configRev,
    statuses,
    checkedIds,
    logs,
    activeTab,
    typeFilter,
    progress,
    meta,
    refreshing,
    displayLogs,
    // helpers
    isCommand,
    statusLabel,
    runtimeOf,
    checkedCount: computed(() => checkedIds.size),
    // actions
    initLauncher,
    reloadConfig,
    saveService,
    deleteService,
    refreshStatus,
    refreshOne,
    startService,
    stopService,
    startSelected,
    stopAll,
    toggleCheck,
    currentLogText,
    clearLogs,
  };
}
