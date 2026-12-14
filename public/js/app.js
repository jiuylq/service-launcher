import { ApiError, apiGet, apiPost } from './core/api.js';
import { $, sleep } from './core/dom.js';
import { createStore } from './core/store.js';
import { createSse } from './core/sse.js';
import { initTheme } from './core/theme.js';
import { createToast } from './components/toast.js';
import { createProgress } from './components/progress-bar.js';
import { createServiceCards, statusLabel } from './components/service-cards.js';
import { createLogPanel } from './components/log-panel.js';
import { createServiceForm } from './components/service-form.js';
import { createOverlay } from './components/overlay.js';
import { createLoginDialog } from './components/login-dialog.js';
import { createApiKeysDialog } from './components/api-keys-dialog.js';
import { createTokenDialog } from './components/token-dialog.js';
import { mountAdminModals } from './components/admin-modals.js';
import { createSession } from './core/session.js';

const STATUS_REFRESH_DELAY = { start: 4500, stop: 5000, restart: 5000 }; // 启停后延迟做一次完整端口探活，校准端口徽标

/**
 * 页面控制器：持有页面状态，负责与后端交互，并把状态变化驱动到各个组件
 */
async function bootstrap() {
  const toast = createToast($('#toasts'));
  const progress = createProgress($('#progress-zone'));
  const logPanel = createLogPanel($('#terminal'), { notify: toast.show });
  const addForm = createServiceForm($('#form-add'));
  const editForm = createServiceForm($('#form-edit'));
  let editingId = null; // 编辑弹窗当前编辑的服务 id
  let configRev = 0; // 配置版本号：与服务端 config.json 的 rev 保持一致，用于保存冲突检测
  let selfSaving = 0; // 正在由本页面发起的保存请求数：用于忽略自己触发的 config-saved 事件

  const addDrawer = createOverlay($('#drawer-mask'), $('#drawer'));
  const editModal = createOverlay($('#modal-mask'), $('#modal'), { onClose: () => { editingId = null; } });
  const cards = createServiceCards($('#cards'), { onAction: handleCardAction });

  // 本机专属工具（访问令牌 / API Key / 接口文档）：只有本机访问时才创建，远程页面连元素都不存在
  let localTools = null;

  // 访问令牌登录弹窗；登录态由后端下发的 Cookie 维护，页面本身不保存令牌
  const login = createLoginDialog($('#login-mask'));
  const session = createSession(login);
  let sessionCheck = null; // 进行中的登录态检查，避免 SSE 连续出错时重复弹窗

  /** 页面状态：服务配置 / 实时状态 / 勾选项 / 类型筛选 */
  const store = createStore({ services: [], statuses: {}, checkedIds: new Set(), typeFilter: 'all' });

  /** 状态变化 → 统一渲染 */
  store.subscribe((state) => {
    cards.render(state);
    logPanel.setServices(state.services);
    $('#check-info').textContent = `已选 ${state.checkedIds.size} 项 / 共 ${state.services.length} 项`;
  });

  /** 采用服务端返回的配置并刷新页面 */
  function adoptConfig(cfg) {
    const services = cfg.services || [];
    configRev = cfg.rev || 0;
    const alive = new Set(services.map((svc) => svc.id));
    store.set({
      services,
      checkedIds: new Set([...store.get().checkedIds].filter((id) => alive.has(id))),
    });
  }

  /** @returns {Promise<Object>} 最新配置 */
  async function reloadConfig() {
    const cfg = await apiGet('/api/config');
    adoptConfig(cfg);
    return cfg;
  }

  /** 更新单个服务的实时状态 */
  function setStatus(id, patch) {
    const state = store.get();
    store.set({ statuses: { ...state.statuses, [id]: { ...(state.statuses[id] || {}), ...patch } } });
  }

  /** 统一提示请求失败（409 冲突时附带最新配置） */
  function reportFailure(err, fallback) {
    if (err instanceof ApiError && err.status === 409 && Array.isArray(err.data.services)) {
      adoptConfig(err.data);
      toast.warn(err.message);
      return;
    }
    toast.err((err && err.message) || fallback);
  }

  /** 拉取所有服务的实时状态（含端口探活） */
  async function refreshStatus(silent = false, button = null) {
    if (button) {
      button.disabled = true;
      button.textContent = '⏳ 检测中...';
    }
    try {
      const list = await apiGet('/api/status');
      store.set({ statuses: Object.fromEntries(list.map((item) => [item.id, item])) });
      if (!silent) toast.ok(`状态已刷新：${list.filter((item) => item.portLive).length}/${list.length} 个服务端口在线`);
      return list;
    } catch (err) {
      if (!silent) reportFailure(err, '状态获取失败');
      return [];
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = '🔄 刷新状态';
      }
    }
  }

  async function handleStart(id) {
    try {
      const result = await apiPost('/api/start', { id });
      if (result.status === 'already') toast.warn('端口已被占用，服务已在运行，已跳过启动');
      else toast.ok('启动指令已下发');
    } catch (err) {
      toast.err(err instanceof ApiError ? err.message : '启动失败');
      return;
    }
    await sleep(STATUS_REFRESH_DELAY.start);
    refreshStatus(true);
  }

  async function handleStop(id) {
    try {
      await apiPost('/api/stop', { id });
      toast.ok('停止指令已下发');
    } catch (err) {
      toast.err(err instanceof ApiError ? err.message : '停止失败');
      return;
    }
    await sleep(STATUS_REFRESH_DELAY.stop);
    refreshStatus(true);
  }

  async function handleRestart(id) {
    try {
      const result = await apiPost('/api/restart', { id });
      if (result.code === 'stop_failed') toast.warn('服务未能及时停止，已中止重启，请查看日志');
      else toast.ok('重启指令已下发');
    } catch (err) {
      toast.err(err instanceof ApiError ? err.message : '重启失败');
      return;
    }
    await sleep(STATUS_REFRESH_DELAY.restart);
    refreshStatus(true);
  }

  /** 在资源管理器中打开日志所在文件夹；id 为空时打开全局日志目录 */
  async function openLogFolder(id) {
    try {
      const result = await apiPost('/api/logs/open-folder', { id });
      toast.ok(`已打开日志目录：${result.dir}`);
    } catch (err) {
      reportFailure(err, '打开日志目录失败');
    }
  }

  /** 刷新单个服务的状态（端口探活） */
  async function handleRefresh(id, button) {
    const svc = store.get().services.find((item) => item.id === id);
    const isCommand = (svc && svc.type) === 'command';
    button?.classList.add('spin');
    try {
      const list = await apiGet('/api/status');
      const statuses = Object.fromEntries(list.map((item) => [item.id, item]));
      store.set({ statuses });
      const status = statuses[id] || {};
      toast.show(
        `${svc ? svc.name : id}：${statusLabel(status.status, isCommand)}${!isCommand && status.portLive ? ' · 端口在线' : ''}`,
        status.portLive || (isCommand && status.status === 'stopped') ? 'ok' : 'warn',
      );
    } catch (err) {
      reportFailure(err, '状态获取失败');
    } finally {
      button?.classList.remove('spin');
    }
  }

  /** 打开编辑弹窗：先同步最新配置（防止覆盖外部修改），再填充当前服务配置 */
  async function openEditor(id) {
    try {
      await reloadConfig();
    } catch (err) {
      reportFailure(err, '配置加载失败');
      return;
    }
    const svc = store.get().services.find((item) => item.id === id);
    if (!svc) {
      toast.err('服务不存在（可能已被删除）');
      return;
    }
    editingId = id;
    $('#modal-title').textContent = `✏️ 编辑配置：${svc.name}`;
    editForm.fill(svc);
    editModal.open();
  }

  /** 保存服务配置（新增与编辑共用）；成功返回 true */
  async function saveService(service) {
    selfSaving += 1;
    try {
      const cfg = await apiPost('/api/config/service', { rev: configRev, service });
      adoptConfig(cfg);
      return true;
    } catch (err) {
      reportFailure(err, '配置保存失败');
      return false;
    } finally {
      selfSaving -= 1;
    }
  }

  /** 卡片上的操作（按钮与勾选） */
  function handleCardAction(action, id, button) {
    switch (action) {
      case 'start': handleStart(id); break;
      case 'stop': handleStop(id); break;
      case 'restart': handleRestart(id); break;
      case 'refresh': handleRefresh(id, button); break;
      case 'log': logPanel.activate(id); break;
      case 'edit': openEditor(id); break;
      case 'toggle': {
        const checked = new Set(store.get().checkedIds);
        if (checked.has(id)) checked.delete(id);
        else checked.add(id);
        store.set({ checkedIds: checked });
        break;
      }
      default: break;
    }
  }

  /* ---------- 实时事件（SSE） ---------- */
  createSse('/api/events', {
    log(evt) {
      logPanel.append(evt.id, { ts: evt.ts || Date.now(), stream: evt.stream, line: evt.line });
    },
    status(evt) {
      const patch = { status: evt.status, pid: evt.pid };
      // 端口在线标记：有 PID 视为在线；停止/失败/未启动时端口必然不再在线
      if (typeof evt.portLive === 'boolean') patch.portLive = evt.portLive;
      else if (evt.pid) patch.portLive = true;
      else if (['stopped', 'failed', 'idle'].includes(evt.status)) patch.portLive = false;
      setStatus(evt.id, patch);
    },
    progress(evt) {
      progress.show(evt.total, evt.done, evt.text, evt.finished);
      if (evt.finished) toast.ok(evt.text);
    },
    init(evt) {
      store.set({
        statuses: { ...store.get().statuses, ...evt.statuses },
      });
    },
    'config-saved'(evt) {
      if (selfSaving > 0) return; // 本页面的保存，响应里已带回最新配置
      apiGet('/api/config')
        .then((cfg) => {
          adoptConfig(cfg);
          const svc = cfg.services.find((item) => item.id === evt.id);
          toast.show(`配置已在其他窗口更新：${svc ? svc.name : '有服务被删除'}`, 'warn');
        })
        .catch(() => {});
    },
    'apikeys-changed'() {
      // Key 变更会改动配置版本号：同步一次 rev，避免之后保存服务报 409；弹窗打开时顺带刷新列表
      reloadConfig().catch(() => {});
      if (localTools?.apiKeysOverlay.isOpen()) localTools.apiKeys.refresh();
    },
    'auth-changed'() {
      // 令牌变更同样会改动 rev；本机正在管理令牌时同步列表
      reloadConfig().catch(() => {});
      if (localTools?.tokensOverlay.isOpen()) localTools.tokens.refresh();
    },
    onOpen(reconnected) {
      if (reconnected) refreshStatus(true); // 断线重连后补一次状态，弥补断线期间的变更
    },
    onError() {
      // 浏览器会自动重连；若连接被拒绝（如登录失效），检查登录态并按需重新弹出登录框
      if (login.isOpen() || sessionCheck) return;
      sessionCheck = session.relogin().finally(() => { sessionCheck = null; });
    },
  });

  /** 生成一个顶栏按钮（本机专属入口用） */
  function headerButton(id, text, title) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'btn btn-sm';
    button.textContent = text;
    button.title = title;
    return button;
  }

  /**
   * 创建本机专属入口：访问令牌、API Key、接口文档
   * 只有确认请求来自本机时才创建这些元素；远程页面既看不到也拿不到，控制台里也删不出一个不存在的按钮
   */
  function installLocalTools() {
    if (localTools) return;
    // 弹窗 HTML 也只在此时注入：远程页面的 DOM 里没有这两个管理弹窗
    const { tokensMask, apiKeysMask } = mountAdminModals();
    const tokensOverlay = createOverlay(tokensMask, $('#tokens-modal'));
    const tokens = createTokenDialog(tokensMask, { notify: toast, refreshConfig: () => reloadConfig().catch(() => {}) });
    const apiKeysOverlay = createOverlay(apiKeysMask, $('#apikeys-modal'));
    const apiKeys = createApiKeysDialog(apiKeysMask, { notify: toast, refreshConfig: () => reloadConfig().catch(() => {}) });

    const tokensButton = headerButton('btn-tokens', '🔐 访问令牌', '管理其他设备登录用的访问令牌（仅本机可用）');
    tokensButton.addEventListener('click', () => {
      tokensOverlay.open();
      tokens.open();
    });

    const docsLink = document.createElement('a');
    docsLink.id = 'btn-docs';
    docsLink.className = 'btn btn-sm';
    docsLink.href = 'docs/';
    docsLink.target = '_blank';
    docsLink.rel = 'noopener';
    docsLink.textContent = '📘 接口文档';
    docsLink.title = '查看接口文档（OpenAPI），可直接在线调试（仅本机可用）';

    const keysButton = headerButton('btn-apikeys', '🔑 API Key', '管理第三方程序调用接口用的 API Key（仅本机可用）');
    keysButton.addEventListener('click', () => {
      apiKeysOverlay.open();
      apiKeys.open();
    });

    // 插在「刷新状态」之前，保持顶栏顺序：主题 · 令牌 · 文档 · Key · 刷新 · 新增
    const anchor = $('#btn-refresh');
    for (const element of [tokensButton, docsLink, keysButton]) anchor.parentNode.insertBefore(element, anchor);

    localTools = { tokensOverlay, tokens, apiKeysOverlay, apiKeys };
  }

  /* ---------- 页面事件绑定 ---------- */
  initTheme($('#btn-theme'));
  $('#btn-refresh').addEventListener('click', (event) => refreshStatus(false, event.currentTarget));
  $('#btn-config').addEventListener('click', () => addDrawer.open());
  login.bindEvents();
  logPanel.bindActions($('.term-copy'), $('.term-clear'));
  logPanel.bindFolderButton($('.term-open-dir'), openLogFolder);
  logPanel.bindTabWheel();
  logPanel.bindCollapse($('#btn-term-collapse'));
  logPanel.bindResize($('.term-resize'));

  // 类型筛选 tab 切换：按类型过滤卡片
  $('#type-tabs').addEventListener('click', (event) => {
    const tab = event.target.closest('.type-tab');
    if (!tab) return;
    for (const item of document.querySelectorAll('#type-tabs .type-tab')) item.classList.toggle('active', item === tab);
    store.set({ typeFilter: tab.dataset.tf });
  });

  // 批量启动选中服务（进度由 SSE progress 事件驱动）
  $('#btn-start-all').addEventListener('click', async () => {
    const ids = [...store.get().checkedIds];
    if (!ids.length) {
      toast.warn('请先勾选要启动的服务');
      return;
    }
    progress.show(ids.length, 0, `开始启动 ${ids.length} 个服务...`);
    try {
      await apiPost('/api/start-batch', { ids });
    } catch (err) {
      progress.hide();
      reportFailure(err, '批量启动失败');
    }
  });

  // 停止全部（命令任务是一次性执行，不在停止范围内）
  $('#btn-stop-all').addEventListener('click', async () => {
    const ids = store.get().services.filter((svc) => (svc.type || 'service') !== 'command').map((svc) => svc.id);
    if (!ids.length) {
      toast.warn('没有可停止的服务');
      return;
    }
    const results = await Promise.all(ids.map((id) => apiPost('/api/stop', { id }).catch(() => null)));
    toast.show(results.every(Boolean) ? '停止指令已全部下发' : '部分服务停止指令下发失败，请查看日志', results.every(Boolean) ? 'ok' : 'warn');
    await sleep(STATUS_REFRESH_DELAY.stop);
    refreshStatus(true);
  });

  // 新增服务
  $('#btn-add-service').addEventListener('click', async () => {
    const svc = addForm.read();
    const error = addForm.validate(svc);
    if (error) {
      toast.err(error);
      return;
    }
    const service = { id: createId(), ...svc };
    if (!(await saveService(service))) return;
    addForm.reset();
    addDrawer.close();
    toast.ok(`「${svc.name}」已添加并保存到 config.json`);
  });

  // 保存修改（单服务更新，不整体覆盖）
  $('#btn-save-service').addEventListener('click', async () => {
    if (!editingId) return;
    const svc = editForm.read();
    const error = editForm.validate(svc);
    if (error) {
      toast.err(error);
      return;
    }
    if (!(await saveService({ id: editingId, ...svc }))) return;
    editModal.close();
    toast.ok(`「${svc.name}」配置已保存`);
  });

  // 删除服务
  $('#btn-del-service').addEventListener('click', async () => {
    if (!editingId) return;
    const svc = store.get().services.find((item) => item.id === editingId);
    if (!window.confirm(`确定删除「${svc ? svc.name : '服务'}」的配置吗？该操作不可撤销。`)) return;
    selfSaving += 1;
    try {
      const cfg = await apiPost('/api/config/delete', { rev: configRev, id: editingId });
      adoptConfig(cfg);
      editModal.close();
      toast.warn(`「${svc ? svc.name : '服务'}」已删除`);
    } catch (err) {
      reportFailure(err, '删除失败');
    } finally {
      selfSaving -= 1;
    }
  });

  /* ---------- 初始化 ---------- */
  await session.ensure(); // 启用了访问令牌且当前设备需要登录时，先完成登录
  const [cfg, logsById] = await Promise.all([apiGet('/api/config'), apiGet('/api/logs')]);
  adoptConfig(cfg);
  logPanel.load(logsById);
  await refreshStatus(true);
  apiGet('/api/meta')
    .then((meta) => {
      if (meta.local === true) installLocalTools(); // 远程访问不创建这些入口
      logPanel.setMeta(meta);
    })
    .catch(() => {});
}

/** 生成服务 id：时间戳 + 随机串，保证唯一 */
function createId() {
  return 'svc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export { bootstrap };
