import { apiGet, apiPost } from '../core/api.js';
import { $, escapeHtml } from '../core/dom.js';

/** 创建时间格式化为 2026-12-14 10:20（本地时区） */
function formatCreatedAt(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 复制文本：优先用剪贴板 API，失败时退回选中 + execCommand（旧环境） */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

/**
 * API Key 管理弹窗：创建、复制、吊销 / 恢复
 * @param {HTMLElement} mask 弹窗遮罩（#apikeys-mask）
 * @param {{notify: {ok: Function, err: Function, warn: Function}, refreshConfig: Function}} deps 提示与配置刷新
 */
export function createApiKeysDialog(mask, { notify, refreshConfig }) {
  const nameInput = $('#apikey-name', mask);
  const createButton = $('#btn-apikey-create', mask);
  const freshBox = $('#apikey-fresh', mask);
  const freshValue = $('#apikey-fresh-value', mask);
  const copyButton = $('#btn-apikey-copy', mask);
  const listBox = $('#apikey-list', mask);
  let busy = false;

  /** 渲染一把 Key 的一行 */
  function rowHtml(key) {
    const state = key.enabled ? '<span class="apikey-state on">启用中</span>' : '<span class="apikey-state off">已吊销</span>';
    return `
      <div class="apikey-row${key.enabled ? '' : ' disabled'}" data-id="${escapeHtml(key.id)}">
        <div class="apikey-main">
          <div class="apikey-title">${escapeHtml(key.name)} ${state}</div>
          <div class="apikey-meta"><code>${escapeHtml(key.prefix)}…</code> · 创建于 ${escapeHtml(formatCreatedAt(key.createdAt))}</div>
        </div>
        <button class="btn btn-sm ${key.enabled ? 'btn-danger' : ''}" data-action="toggle" data-enabled="${key.enabled}">${key.enabled ? '吊销' : '恢复'}</button>
      </div>`;
  }

  /** 渲染列表；没有 Key 时给出空状态说明 */
  function renderList(data) {
    if (!data.keys.length) {
      listBox.innerHTML = `<div class="apikey-empty">还没有 API Key。${data.tokenEnabled ? '页面已用访问令牌保护，第三方程序可以另外创建一把 Key。' : '未启用访问令牌时，本机访问已免凭证；其他设备或第三方程序需要一把 Key。'}</div>`;
      return;
    }
    listBox.innerHTML = data.keys.map(rowHtml).join('');
  }

  /** 拉取列表（打开弹窗、创建、切换后调用） */
  async function refresh() {
    try {
      renderList(await apiGet('/api/apikeys'));
    } catch (err) {
      listBox.innerHTML = `<div class="apikey-empty">读取失败：${escapeHtml((err && err.message) || '未知错误')}</div>`;
    }
  }

  async function create() {
    if (busy) return;
    busy = true;
    createButton.disabled = true;
    try {
      const result = await apiPost('/api/apikeys/create', { name: nameInput.value.trim() });
      freshValue.textContent = result.key;
      freshBox.hidden = false;
      nameInput.value = '';
      await refresh();
      notify.ok('已生成新 API Key，请复制保存（只显示这一次）');
    } catch (err) {
      notify.err((err && err.message) || '生成失败');
    } finally {
      busy = false;
      createButton.disabled = false;
    }
  }

  async function toggle(id, enabled, button) {
    button.disabled = true;
    try {
      await apiPost('/api/apikeys/toggle', { id, enabled: !enabled });
      await refresh();
      await refreshConfig(); // 配置 rev 变了，同步一次，避免下一次保存服务时报冲突
      notify.warn(enabled ? '已吊销该 Key，它立刻失效' : '已恢复该 Key');
    } catch (err) {
      button.disabled = false;
      notify.err((err && err.message) || '操作失败');
    }
  }

  // 列表用事件委托：Key 会动态刷新
  listBox.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="toggle"]');
    if (!button) return;
    const row = button.closest('.apikey-row');
    if (!row) return;
    toggle(row.dataset.id, button.dataset.enabled === 'true', button);
  });

  createButton.addEventListener('click', create);
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') create();
  });
  copyButton.addEventListener('click', async () => {
    if (!(await copyText(freshValue.textContent))) {
      notify.err('复制失败，请手动选中后复制');
      return;
    }
    notify.ok('已复制到剪贴板');
  });

  return {
    /** 打开并加载列表；生成结果区域重置，避免残留旧 Key */
    open() {
      freshBox.hidden = true;
      freshValue.textContent = '';
      refresh();
    },

    /** 重新拉取列表（其他窗口改动 Key 时由页面调用） */
    refresh,
  };
}
