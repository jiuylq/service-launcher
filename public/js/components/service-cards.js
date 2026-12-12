import { $, escapeHtml } from '../core/dom.js';

const COMMAND_TYPE = 'command';
const LIVE_STATES = ['running', 'already'];

const SERVICE_LABELS = {
  idle: '未启动',
  checking: '检查端口中...',
  starting: '启动中...',
  running: '运行中',
  already: '运行中（守护/外部）',
  stopping: '停止中...',
  stopped: '已停止',
  failed: '启动失败',
};

const COMMAND_LABELS = {
  idle: '未执行',
  checking: '准备执行...',
  starting: '执行中...',
  running: '执行中',
  already: '执行中',
  stopping: '停止中...',
  stopped: '已完成',
  failed: '执行失败',
};

/**
 * 状态文案（命令任务与服务的文案不同）
 * @param {string} status 状态值
 * @param {boolean} [isCommand] 是否命令任务
 */
export function statusLabel(status, isCommand = false) {
  const labels = isCommand ? COMMAND_LABELS : SERVICE_LABELS;
  return labels[status] || status;
}

/**
 * 服务卡片网格
 * 渲染方式为按 id 复用卡片元素：状态变化时只更新内容，不重建节点（避免闪烁与动画重播）。
 * @param {HTMLElement} container 卡片容器
 * @param {{onAction: (action: string, id: string, button: HTMLElement|null) => void}} options 卡片操作回调
 */
export function createServiceCards(container, { onAction }) {
  /** @type {Map<string, HTMLElement>} */
  const elements = new Map();
  /** 卡片当前已绘制的 HTML，用于跳过无变化的重绘 */
  const rendered = new WeakMap();

  function statusOf(state, id) {
    return state.statuses[id] || { status: 'idle', pid: null, portLive: false };
  }

  /** 生成卡片内部 HTML */
  function innerHtml(svc, status, checked) {
    const isCommand = svc.type === COMMAND_TYPE;
    const name = escapeHtml(svc.name);
    const pid = status.pid ? `<span class="pid-text">PID ${escapeHtml(status.pid)}</span>` : '';
    let badge = '';
    if (isCommand) {
      badge = '<span class="type-badge">⚡ 命令任务</span>';
    } else if (svc.port) {
      badge = `<span class="port-badge ${status.portLive ? 'live' : ''}">:${escapeHtml(svc.port)}${status.portLive ? ' 在线' : ''}</span>`;
    }

    const schedule = svc.order > 0 || svc.delay > 0
      ? `<div class="meta-row"><span class="k">启动</span><span class="run-meta">${[svc.order > 0 ? `顺序 ${svc.order}` : '', svc.delay > 0 ? `延迟 ${svc.delay} 秒` : ''].filter(Boolean).join(' · ')}</span></div>`
      : '';

    const primary = isCommand
      ? `<button class="btn btn-sm btn-primary" data-act="start" data-id="${escapeHtml(svc.id)}">▶ 执行</button>`
      : `<button class="btn btn-sm btn-primary" data-act="start" data-id="${escapeHtml(svc.id)}">▶ 启动</button>`
        + `<button class="btn btn-sm" data-act="stop" data-id="${escapeHtml(svc.id)}">⏹ 停止</button>`
        + `<button class="btn btn-sm" data-act="restart" data-id="${escapeHtml(svc.id)}" title="停止后重新启动该服务">🔁 重启</button>`;
    const tools = `<button class="btn btn-sm" data-act="refresh" data-id="${escapeHtml(svc.id)}" title="刷新此服务状态（端口探活）">🔄</button>`
      + `<button class="btn btn-sm" data-act="log" data-id="${escapeHtml(svc.id)}">📜 日志</button>`;

    return `
      <div class="card-top">
        <div class="checkbox"></div>
        <div class="card-name" title="${name}">${name}</div>
        <button class="edit-btn" data-act="edit" data-id="${escapeHtml(svc.id)}" title="${isCommand ? '编辑此命令配置' : '编辑此服务配置'}">✏️</button>
        <span class="status-dot st-${status.status}"></span>
      </div>
      <div class="card-body">
        <div class="meta-row"><span class="k">命令</span><span class="v" title="${escapeHtml(svc.command)}">${escapeHtml(svc.command)}</span></div>
        <div class="meta-row"><span class="k">目录</span><span class="v" title="${escapeHtml(svc.cwd)}">${escapeHtml(svc.cwd)}</span></div>
        ${schedule}
        <div class="meta-row status-row">
          <span class="status-text st-${status.status}">${statusLabel(status.status, isCommand)}</span>${pid}${badge}
        </div>
      </div>
      <div class="card-foot">
        <div class="card-actions">${primary}</div>
        <div class="card-tools">${tools}</div>
      </div>`;
  }

  /** 把服务配置与状态绘制到卡片元素上（内容未变化时跳过，保留悬停/旋转等交互状态） */
  function paint(card, svc, status, checked) {
    const classes = ['card'];
    if (checked) classes.push('checked');
    if (LIVE_STATES.includes(status.status)) classes.push('running-state');
    if (status.status === 'failed') classes.push('failed-state');
    const className = classes.join(' ');
    if (card.className !== className) card.className = className;

    const html = innerHtml(svc, status, checked);
    if (rendered.get(card) !== html) {
      card.innerHTML = html;
      rendered.set(card, html);
    }
  }

  /**
   * 按最新状态渲染全部卡片
   * @param {{services: Array, statuses: Object, checkedIds: Set<string>, typeFilter: string}} state 页面状态
   */
  function render(state) {
    const list = state.services.filter((svc) => state.typeFilter === 'all' || (svc.type || 'service') === state.typeFilter);
    const visibleIds = new Set(list.map((svc) => svc.id));

    // 移除已删除或被筛选掉的卡片
    for (const [id, card] of elements) {
      if (!visibleIds.has(id)) {
        card.remove();
        elements.delete(id);
      }
    }
    $('.empty-state', container)?.remove();

    let cursor = container.firstElementChild;
    for (const svc of list) {
      let card = elements.get(svc.id);
      if (!card) {
        card = document.createElement('div');
        card.dataset.id = svc.id;
        elements.set(svc.id, card);
      }
      paint(card, svc, statusOf(state, svc.id), state.checkedIds.has(svc.id));
      if (cursor !== card) container.insertBefore(card, cursor); // 仅在顺序不一致时移动节点
      cursor = card.nextElementSibling;
    }

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML = `<div class="big">📭</div>${state.typeFilter === 'all' ? '暂无配置，点击右上角「新增服务」添加' : '该类型下暂无配置'}`;
      container.appendChild(empty);
    }
  }

  container.addEventListener('click', (event) => {
    const actionTarget = event.target.closest('[data-act]');
    if (actionTarget) {
      onAction(actionTarget.dataset.act, actionTarget.dataset.id, actionTarget);
      return;
    }
    const card = event.target.closest('.card');
    if (card) onAction('toggle', card.dataset.id, null);
  });

  return { render };
}
