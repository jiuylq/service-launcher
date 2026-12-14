import { apiGet, apiPost } from '../core/api.js';
import { $, escapeHtml } from '../core/dom.js';

/** 登录有效期的展示文案 */
function ttlLabel(days) {
  const value = Number(days);
  return value > 0 ? `${value} 天` : '永久';
}

/** 创建时间格式化为 2026-12-14 10:20（本地时区） */
function formatCreatedAt(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 复制文本：优先用剪贴板 API，失败时退回选中 + execCommand */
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
 * 访问令牌管理弹窗：生成、复制、吊销 / 恢复、删除，以及清除 config.json 里的旧令牌
 * @param {HTMLElement} mask 弹窗遮罩（#tokens-mask）
 * @param {{notify: Object, refreshConfig: Function}} deps
 */
export function createTokenDialog(mask, { notify, refreshConfig }) {
  const nameInput = $('#token-name', mask);
  const ttlSelect = $('#token-ttl', mask);
  const createButton = $('#btn-token-create', mask);
  const freshBox = $('#token-fresh', mask);
  const freshValue = $('#token-fresh-value', mask);
  const copyButton = $('#btn-token-copy', mask);
  const listBox = $('#token-list', mask);
  let busy = false;

  /** config.json 里的旧令牌：也作为列表中的一行，放在最前面 */
  function legacyRowHtml() {
    return `
      <div class="apikey-row" data-legacy="true">
        <div class="apikey-main">
          <div class="apikey-title">config.json 中的令牌 <span class="apikey-state on">启用中</span></div>
          <div class="apikey-meta"><code>auth.token</code> · 无单独有效期（登录 30 天后需重新输入）</div>
        </div>
        <button class="btn btn-sm btn-danger" data-action="clear-legacy">清除</button>
      </div>`;
  }

  /** 一行令牌 */
  function rowHtml(token) {
    const state = token.enabled ? '<span class="apikey-state on">启用中</span>' : '<span class="apikey-state off">已吊销</span>';
    return `
      <div class="apikey-row${token.enabled ? '' : ' disabled'}" data-id="${escapeHtml(token.id)}">
        <div class="apikey-main">
          <div class="apikey-title">${escapeHtml(token.name)} ${state}</div>
          <div class="apikey-meta"><code>${escapeHtml(token.prefix)}…</code> · 登录有效期 ${ttlLabel(token.ttlDays)} · 创建于 ${escapeHtml(formatCreatedAt(token.createdAt))}</div>
        </div>
        <button class="btn btn-sm ${token.enabled ? 'btn-danger' : ''}" data-action="toggle" data-enabled="${token.enabled}">${token.enabled ? '吊销' : '恢复'}</button>
        <button class="btn btn-sm" data-action="delete" title="从配置里删除这条记录">删除</button>
      </div>`;
  }

  function renderList(data) {
    const rows = [...(data.legacy.configured ? [legacyRowHtml()] : []), ...data.tokens.map(rowHtml)];
    listBox.innerHTML = rows.length
      ? rows.join('')
      : '<div class="apikey-empty">还没有令牌。也可以继续使用 config.json 里的 auth.token；建议在上方生成一把新的。</div>';
  }

  /** 拉取列表（打开弹窗、增删改后调用） */
  async function refresh() {
    try {
      renderList(await apiGet('/api/tokens'));
    } catch (err) {
      listBox.innerHTML = `<div class="apikey-empty">读取失败：${escapeHtml((err && err.message) || '未知错误')}</div>`;
    }
  }

  async function create() {
    if (busy) return;
    busy = true;
    createButton.disabled = true;
    try {
      const result = await apiPost('/api/tokens/create', { name: nameInput.value.trim(), ttlDays: Number(ttlSelect.value) });
      freshValue.textContent = result.token;
      freshBox.hidden = false;
      nameInput.value = '';
      await refresh();
      notify.ok('已生成新令牌，请复制保存（只显示这一次）');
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
      await apiPost('/api/tokens/toggle', { id, enabled: !enabled });
      await refresh();
      await refreshConfig(); // 配置 rev 变了，同步一次，避免下一次保存服务报冲突
      notify.warn(enabled ? '已吊销该令牌，用它登录的设备需要重新登录' : '已恢复该令牌');
    } catch (err) {
      button.disabled = false;
      notify.err((err && err.message) || '操作失败');
    }
  }

  async function remove(id, button) {
    if (!window.confirm('删除后这条令牌记录会从 config.json 中移除，确定删除吗？')) return;
    button.disabled = true;
    try {
      await apiPost('/api/tokens/delete', { id });
      await refresh();
      await refreshConfig();
      notify.warn('令牌记录已删除');
    } catch (err) {
      button.disabled = false;
      notify.err((err && err.message) || '删除失败');
    }
  }

  async function clearLegacy(button) {
    if (!window.confirm('清除后 config.json 里的 auth.token 将失效，其他设备需要用页面生成的令牌登录。确定清除吗？')) return;
    button.disabled = true;
    try {
      await apiPost('/api/tokens/legacy/clear', {});
      await refresh();
      await refreshConfig();
      notify.warn('已清除 config.json 中的令牌');
    } catch (err) {
      button.disabled = false;
      notify.err((err && err.message) || '清除失败');
    }
  }

  // 事件委托：列表会动态刷新（含 config.json 旧令牌的「清除」）
  listBox.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const row = button.closest('.apikey-row');
    if (!row) return;
    const action = button.dataset.action;
    if (action === 'clear-legacy') clearLegacy(button);
    else if (action === 'toggle') toggle(row.dataset.id, button.dataset.enabled === 'true', button);
    else if (action === 'delete') remove(row.dataset.id, button);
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
    /** 打开并加载列表；新建结果区域重置，避免残留旧令牌 */
    open() {
      freshBox.hidden = true;
      freshValue.textContent = '';
      refresh();
    },

    /** 其他窗口改动了令牌时由页面调用 */
    refresh,
  };
}
