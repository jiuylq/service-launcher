import { $, formatTime } from '../core/dom.js';
import { storage } from '../core/storage.js';

const ALL_TAB = 'all';
const MAX_LINES_PER_SERVICE = 3000; // 单个服务在页面内保留的日志行数
const MAX_LINES_ALL = 5000; // 「全部」聚合保留的日志行数
const MAX_DOM_LINES = 1500; // 终端内最多保留的 DOM 行数（更早的移除，避免长时间运行后页面卡顿）
const REPLAY_LINES = 500; // 切换 tab 时最多重放的行数
const STICK_TO_BOTTOM_DISTANCE = 60; // 距底部小于该距离时自动滚动到底
const MIN_HEIGHT = 140; // 面板最小高度
const BOTTOM_KEEP = 220; // 拖大面板时距窗口底部至少保留的空间
const HEIGHT_KEY = 'term-height';
const COLLAPSED_KEY = 'term-collapsed';
const EMPTY_INITIAL = '等待服务启动后输出日志...';
const EMPTY_NONE = '该服务暂无日志';

/**
 * 实时日志面板：tab 切换、日志渲染、复制/清空、高度拖拽
 * @param {HTMLElement} root 面板根元素（.terminal）
 * @param {{notify: (message: string, kind?: string) => void}} options 提示回调
 */
export function createLogPanel(root, { notify }) {
  const body = $('.term-body', root);
  const tabsHost = $('.term-tabs', root);
  const fixedTabsHost = $('.term-tabs-static', root);
  const dirEl = $('.term-dir', root);

  /** @type {Record<string, Array<{ts: number, stream: string, line: string}>>}} 各服务日志，all 为聚合视图 */
  const logs = { [ALL_TAB]: [] };
  let services = [];
  let servicesSignature = '';
  let activeTab = ALL_TAB;
  let globalLogDir = ''; // 全局日志目录（未单独配置日志目录的服务使用）
  let configPath = '';
  let collapsed = storage.get(COLLAPSED_KEY, '0') === '1'; // 面板是否收起（只留头部），状态记忆到 localStorage

  /** 面板头部显示当前 tab 对应的日志目录：单个服务单独配置了目录时显示其目录，否则显示全局目录 */
  function updateDirLabel() {
    const svc = activeTab === ALL_TAB ? null : services.find((item) => item.id === activeTab);
    const dir = svc && svc.logDir ? svc.logDir : globalLogDir;
    dirEl.textContent = dir ? `📁 日志: ${dir}` : '';
    dirEl.title = [dir ? `日志目录: ${dir}` : '', configPath ? `配置文件: ${configPath}` : ''].filter(Boolean).join('\n');
  }

  /** 同步收起/展开状态：容器类名、按钮图标方向与无障碍属性 */
  function syncCollapsed(button) {
    root.classList.toggle('collapsed', collapsed);
    if (!button) return;
    const label = collapsed ? '展开日志面板' : '收起日志面板';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-expanded', String(!collapsed));
  }

  /** 距底部很近时视为「贴底」，新日志到达后自动滚动 */
  function isNearBottom() {
    return body.scrollHeight - body.scrollTop - body.clientHeight < STICK_TO_BOTTOM_DISTANCE;
  }

  function showEmpty(message) {
    body.innerHTML = `<div class="term-empty"></div>`;
    $('.term-empty', body).textContent = message;
  }

  function appendRow(entry) {
    if (collapsed) return; // 收起时不渲染 DOM，展开时统一重放，避免隐藏区域越积越多
    $('.term-empty', body)?.remove();
    const row = document.createElement('div');
    row.className = `log-line ${entry.stream}`;
    const time = document.createElement('span');
    time.className = 'lv';
    time.textContent = formatTime(entry.ts);
    row.append(time, document.createTextNode(entry.line)); // 以文本节点插入，天然防注入
    body.appendChild(row);
    while (body.childElementCount > MAX_DOM_LINES) body.firstElementChild.remove();
    if (isNearBottom()) body.scrollTop = body.scrollHeight;
  }

  /** 截断数组到指定长度 */
  function trim(list, limit) {
    if (list.length > limit) list.splice(0, list.length - limit);
  }

  function renderTabs() {
    tabsHost.innerHTML = '';
    fixedTabsHost.innerHTML = '';
    const createTab = (id, label, host) => {
      const tab = document.createElement('div');
      tab.className = `term-tab ${activeTab === id ? 'active' : ''}`;
      tab.textContent = label;
      tab.addEventListener('click', () => {
        activeTab = id;
        renderTabs();
        updateDirLabel();
        replay();
      });
      host.appendChild(tab);
    };
    createTab(ALL_TAB, '📊 全部', fixedTabsHost);
    for (const svc of services) createTab(svc.id, svc.name, tabsHost);
  }

  /** 按时间归并所有服务的日志，生成「全部」聚合视图 */
  function rebuildAll() {
    logs.all = Object.entries(logs)
      .filter(([id]) => id !== ALL_TAB)
      .flatMap(([, list]) => list)
      .sort((a, b) => a.ts - b.ts);
    trim(logs.all, MAX_LINES_ALL);
  }

  /** 切换 tab 时重放该 tab 的历史日志 */
  function replay() {
    body.innerHTML = '';
    const list = activeTab === ALL_TAB ? logs.all : logs[activeTab] || [];
    if (!list.length) {
      showEmpty(EMPTY_NONE);
      return;
    }
    for (const entry of list.slice(-REPLAY_LINES)) appendRow(entry);
    body.scrollTop = body.scrollHeight;
  }

  return {
    /**
     * 页面初始化时载入各服务的已有日志
     * @param {Record<string, Array>} logsById 后端返回的全部服务日志
     */
    load(logsById) {
      for (const [id, list] of Object.entries(logsById || {})) {
        if (Array.isArray(list) && list.length) logs[id] = list.slice(-MAX_LINES_PER_SERVICE);
      }
      rebuildAll();
      replay();
      if (!logs.all.length && activeTab === ALL_TAB) showEmpty(EMPTY_INITIAL);
    },

    /**
     * 同步服务列表（仅在列表发生变化时重绘 tab，避免打断 tab 栏的滚动位置）
     * @param {Array} list 服务配置列表
     */
    setServices(list) {
      services = list; // 日志目录可能被修改，始终采用最新配置
      const signature = list.map((svc) => `${svc.id}:${svc.name}:${svc.logDir || ''}`).join('|');
      if (signature === servicesSignature) return;
      servicesSignature = signature;
      if (activeTab !== ALL_TAB && !list.some((svc) => svc.id === activeTab)) activeTab = ALL_TAB;
      renderTabs();
      updateDirLabel();
    },

    /**
     * 追加一行实时日志
     * @param {string} id 服务 id
     * @param {{ts: number, stream: string, line: string}} entry 日志行
     */
    append(id, entry) {
      if (!logs[id]) logs[id] = [];
      logs[id].push(entry);
      trim(logs[id], MAX_LINES_PER_SERVICE);
      logs.all.push(entry);
      trim(logs.all, MAX_LINES_ALL);
      if (activeTab === ALL_TAB || activeTab === id) appendRow(entry);
    },

    /** 切换到指定服务的日志 tab */
    activate(id) {
      activeTab = id;
      renderTabs();
      updateDirLabel();
      replay();
    },

    /**
     * 记录全局日志目录与配置文件路径，用于面板头部的目录显示
     * @param {{logDir: string, configPath: string}} meta 后端返回的基础信息
     */
    setMeta(meta) {
      globalLogDir = meta.logDir || '';
      configPath = meta.configPath || '';
      updateDirLabel();
    },

    /** 清空当前 tab 的页面日志（不影响磁盘上的日志文件） */
    clearCurrent() {
      if (activeTab === ALL_TAB) logs.all = [];
      else logs[activeTab] = [];
      showEmpty('日志已清空');
    },

    /** 复制当前 tab 的日志到剪贴板 */
    async copyCurrent() {
      const list = activeTab === ALL_TAB ? logs.all : logs[activeTab] || [];
      try {
        await navigator.clipboard.writeText(list.map((entry) => entry.line).join('\n'));
        notify('日志已复制到剪贴板', 'ok');
      } catch (err) {
        notify('复制失败，请检查浏览器剪贴板权限', 'err');
      }
    },

    /** 绑定复制 / 清空按钮 */
    bindActions(copyButton, clearButton) {
      copyButton.addEventListener('click', () => copyCurrent());
      clearButton.addEventListener('click', () => clearCurrent());
    },

    /**
     * 绑定「打开日志目录」按钮：在资源管理器中打开当前 tab 的日志所在文件夹
     * @param {HTMLElement} button 按钮元素
     * @param {(id: string|null) => void} handler 点击回调；id 为 null 表示「全部」tab，打开全局日志目录
     */
    bindFolderButton(button, handler) {
      button.addEventListener('click', () => handler(activeTab === ALL_TAB ? null : activeTab));
    },

    /** tab 栏滚轮横向滚动：悬停时滚轮（上下/左右）转为左右滚动 */
    bindTabWheel() {
      tabsHost.addEventListener('wheel', (event) => {
        if (tabsHost.scrollWidth <= tabsHost.clientWidth) return; // 未溢出时不拦截默认行为
        event.preventDefault();
        tabsHost.scrollLeft += Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      }, { passive: false });
    },

    /**
     * 绑定头部「收起 / 展开」按钮：收起后只保留状态栏，展开时重建当前 tab 的日志
     * @param {HTMLElement} button 按钮元素
     */
    bindCollapse(button) {
      syncCollapsed(button);
      button.addEventListener('click', () => {
        collapsed = !collapsed;
        storage.set(COLLAPSED_KEY, collapsed ? '1' : '0');
        syncCollapsed(button);
        if (collapsed) return;
        replay();
        body.scrollTop = body.scrollHeight;
      });
    },

    /** 顶部拖拽条：按住上下拖动调节面板高度，松手后记忆到 localStorage */
    bindResize(handle) {      const saved = Number.parseInt(storage.get(HEIGHT_KEY, ''), 10);
      if (saved >= MIN_HEIGHT) root.style.height = saved + 'px';

      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        handle.classList.add('dragging');
        document.body.classList.add('term-resizing');
        const startY = event.clientY;
        const startHeight = root.getBoundingClientRect().height;

        const onMove = (moveEvent) => {
          const max = window.innerHeight - BOTTOM_KEEP;
          // 向上拖增高、向下拖减低，并做范围钳制
          root.style.height = Math.min(max, Math.max(MIN_HEIGHT, startHeight + (startY - moveEvent.clientY))) + 'px';
        };
        const onUp = () => {
          handle.classList.remove('dragging');
          document.body.classList.remove('term-resizing');
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          storage.set(HEIGHT_KEY, String(Math.round(root.getBoundingClientRect().height)));
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });
    },
  };
}
