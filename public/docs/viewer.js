import { escapeHtml } from '../js/core/dom.js';
import { storage } from '../js/core/storage.js';

/** 凭证保存在本机浏览器，避免每次试调都重新粘贴 */
const AUTH_KEY = 'docs-auth';
const THEME_KEY = 'theme';

const navBox = document.getElementById('docs-nav');
const contentBox = document.getElementById('docs-content');
const authType = document.getElementById('auth-type');
const authValue = document.getElementById('auth-value');

let spec = null;

/** 读取保存的凭证 */
function readAuth() {
  const saved = storage.get(AUTH_KEY);
  if (!saved) return { type: 'apiKey', value: '' };
  try {
    const parsed = JSON.parse(saved);
    return { type: parsed.type === 'bearer' ? 'bearer' : 'apiKey', value: String(parsed.value || '') };
  } catch (err) {
    return { type: 'apiKey', value: '' };
  }
}

/** 写回凭证（只存在本机，不上送服务端） */
function saveAuth() {
  storage.set(AUTH_KEY, JSON.stringify({ type: authType.value, value: authValue.value.trim() }));
}

/** 依据凭证类型生成请求头 */
function authHeader() {
  const value = authValue.value.trim();
  if (!value) return {};
  return authType.value === 'bearer' ? { Authorization: `Bearer ${value}` } : { 'X-API-Key': value };
}

/** 从 paths 展开出「一个接口」的列表 */
function collectOperations(specDoc) {
  return Object.entries(specDoc.paths || {}).flatMap(([path, methods]) => Object.entries(methods)
    .filter(([method]) => ['get', 'post', 'put', 'delete', 'patch'].includes(method))
    .map(([method, op]) => ({ path, method: method.toUpperCase(), op, tag: (op.tags || ['其他'])[0] })));
}

/** 左侧导航：按 tag 分组 */
function renderNav(operations) {
  const tags = (spec.tags || []).map((tag) => tag.name);
  for (const op of operations) if (!tags.includes(op.tag)) tags.push(op.tag);
  navBox.innerHTML = tags.filter((tag) => operations.some((op) => op.tag === tag)).map((tag) => {
    const items = operations.filter((op) => op.tag === tag).map((op) => `
      <button class="nav-item" data-path="${escapeHtml(op.path)}" data-method="${op.method}">
        <span class="method method-${op.method.toLowerCase()}">${op.method}</span>
        <span class="nav-text">${escapeHtml(op.op.summary || op.path)}</span>
      </button>`).join('');
    return `<div class="nav-group"><div class="nav-group-title">${escapeHtml(tag)}</div>${items}</div>`;
  }).join('');
}

/** 把 schema 里的属性名 + 类型列出来 */
function propertiesHint(schema) {
  if (!schema || !schema.properties) return '';
  const rows = Object.entries(schema.properties).map(([name, prop]) => {
    const required = (schema.required || []).includes(name) ? '<b class="req">*</b>' : '';
    const type = prop.type || (prop.$ref ? 'object' : 'any');
    return `<tr><td><code>${escapeHtml(name)}</code>${required}</td><td>${escapeHtml(type)}</td><td>${escapeHtml(prop.description || '')}</td></tr>`;
  }).join('');
  return `<table class="docs-table"><thead><tr><th>字段</th><th>类型</th><th>说明</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** 根据属性生成一份可编辑的请求体草稿（含选填字段，便于直接改值试调） */
function bodyDraft(schema) {
  if (!schema || !schema.properties) return '{}';
  const draft = {};
  for (const [name, prop] of Object.entries(schema.properties)) {
    if (prop.$ref || prop.type === 'object') draft[name] = {};
    else if (prop.type === 'boolean') draft[name] = false;
    else if (prop.type === 'number' || prop.type === 'integer') draft[name] = 0;
    else if (prop.type === 'array') draft[name] = [];
    else draft[name] = prop.enum ? prop.enum[0] : '';
  }
  return JSON.stringify(draft, null, 2);
}

/** 响应表 */
function responsesHtml(responses) {
  const rows = Object.entries(responses || {}).map(([code, res]) => {
    const schema = res.content && res.content['application/json'] && res.content['application/json'].schema;
    return `<tr><td><code>${escapeHtml(code)}</code></td><td>${escapeHtml(res.description || '')}</td><td><code>${escapeHtml(schema ? JSON.stringify(schema) : '—')}</code></td></tr>`;
  }).join('');
  return `<table class="docs-table"><thead><tr><th>状态码</th><th>说明</th><th>响应结构</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** 生成 curl 示例，便于第三方直接照抄 */
function curlOf(op, path) {
  const url = `${location.origin}${path}`;
  const parts = [`curl -X ${op.method} "${url}"`];
  if (op.security === undefined || op.security) parts.push('-H "X-API-Key: $SL_API_KEY"');
  if (op.requestBody) parts.push('-H "Content-Type: application/json"', `-d '${bodyDraft(op.requestBody.content['application/json'].schema).replace(/\n/g, '')}'`);
  return parts.join(' \\\n  ');
}

/** 渲染接口详情 + 试调用区 */
function renderOperation(item) {
  const { path, method, op } = item;
  const params = op.parameters || [];
  const publicApi = op.security && op.security.length === 0;
  const schema = op.requestBody && op.requestBody.content && op.requestBody.content['application/json']
    && op.requestBody.content['application/json'].schema;

  contentBox.innerHTML = `
    <div class="op-head">
      <span class="method method-${method.toLowerCase()}">${method}</span>
      <code class="op-path">${escapeHtml(path)}</code>
      <span class="op-auth">${publicApi ? '公开接口' : '需要 API Key / 访问令牌'}</span>
    </div>
    <h2>${escapeHtml(op.summary || path)}</h2>
    ${op.description ? `<p class="op-desc">${escapeHtml(op.description)}</p>` : ''}
    ${params.length ? `<h3>参数</h3><table class="docs-table"><thead><tr><th>名称</th><th>位置</th><th>必填</th><th>说明</th></tr></thead><tbody>${params.map((p) => `<tr><td><code>${escapeHtml(p.name)}</code></td><td>${escapeHtml(p.in)}</td><td>${p.required ? '是' : '否'}</td><td>${escapeHtml(p.description || '')}</td></tr>`).join('')}</tbody></table>` : ''}
    ${schema ? `<h3>请求体</h3>${propertiesHint(schema)}` : ''}
    <h3>响应</h3>${responsesHtml(op.responses)}
    <h3>curl 示例</h3><pre class="docs-pre" id="curl-box">${escapeHtml(curlOf(op, path))}</pre>
    <button class="docs-btn" id="btn-copy-curl" type="button">📋 复制 curl</button>

    <div class="try-box">
      <h3>试一下</h3>
      <div class="try-fields">
        ${params.filter((p) => p.in === 'query').map((p) => `<label>${escapeHtml(p.name)}<input data-query="${escapeHtml(p.name)}" placeholder="${escapeHtml(p.description || '')}"></label>`).join('')}
      </div>
      ${schema ? `<label class="try-body">请求体<textarea id="try-body" spellcheck="false">${escapeHtml(bodyDraft(schema))}</textarea></label>` : ''}
      <div class="try-actions">
        <button class="docs-btn primary" id="btn-try" type="button">发送请求</button>
        <span class="try-note">凭证取自右上角输入框，请求从本页发出（同源，带 Cookie）</span>
      </div>
      <div class="try-result" id="try-result" hidden></div>
    </div>`;

  document.getElementById('btn-copy-curl').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(curlOf(op, path));
      document.getElementById('btn-copy-curl').textContent = '✅ 已复制';
    } catch (err) {
      document.getElementById('btn-copy-curl').textContent = '复制失败，请手动选中';
    }
  });

  document.getElementById('btn-try').addEventListener('click', () => send(item));
}

/** 发送试调用并展示结果 */
async function send(item) {
  const button = document.getElementById('btn-try');
  const resultBox = document.getElementById('try-result');
  button.disabled = true;
  button.textContent = '请求中...';
  try {
    let url = item.path;
    const query = new URLSearchParams();
    for (const input of contentBox.querySelectorAll('[data-query]')) {
      if (input.value.trim()) query.set(input.dataset.query, input.value.trim());
    }
    if ([...query].length) url += `?${query}`;

    const options = { method: item.method, headers: { Accept: 'application/json', ...authHeader() }, credentials: 'same-origin' };
    const bodyEl = document.getElementById('try-body');
    if (bodyEl && bodyEl.value.trim()) {
      options.headers['Content-Type'] = 'application/json';
      options.body = bodyEl.value;
    }

    const response = await fetch(url, options);
    const text = await response.text();
    let pretty = text;
    try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch (err) { /* 非 JSON 原样显示 */ }
    resultBox.hidden = false;
    resultBox.innerHTML = `<div class="try-status ${response.ok ? 'ok' : 'bad'}">${response.status} ${response.statusText || ''}</div><pre class="docs-pre">${escapeHtml(pretty || '（空响应）')}</pre>`;
  } catch (err) {
    resultBox.hidden = false;
    resultBox.innerHTML = `<div class="try-status bad">请求失败</div><pre class="docs-pre">${escapeHtml((err && err.message) || String(err))}</pre>`;
  } finally {
    button.disabled = false;
    button.textContent = '发送请求';
  }
}

/** 加载规范并渲染 */
async function boot() {
  try {
    const response = await fetch('/api/openapi.json', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`加载失败（${response.status}）`);
    spec = await response.json();
  } catch (err) {
    contentBox.innerHTML = `<div class="docs-loading">接口文档加载失败：${escapeHtml(err.message)}</div>`;
    return;
  }

  document.getElementById('docs-sub').textContent = `接口文档 · OpenAPI ${spec.info.version || ''} · ${location.host}`;
  const operations = collectOperations(spec);
  renderNav(operations);

  navBox.addEventListener('click', (event) => {
    const button = event.target.closest('.nav-item');
    if (!button) return;
    for (const item of navBox.querySelectorAll('.nav-item')) item.classList.toggle('active', item === button);
    const target = operations.find((op) => op.path === button.dataset.path && op.method === button.dataset.method);
    if (target) renderOperation(target);
  });

  if (operations.length) {
    const first = operations[0];
    const firstItem = [...navBox.querySelectorAll('.nav-item')]
      .find((item) => item.dataset.path === first.path && item.dataset.method === first.method);
    firstItem?.click();
  }
}

/* ---------- 凭证输入与主题 ---------- */
const saved = readAuth();
authType.value = saved.type;
authValue.value = saved.value;
authType.addEventListener('change', saveAuth);
authValue.addEventListener('input', saveAuth);
document.getElementById('auth-toggle').addEventListener('click', () => {
  const show = authValue.type === 'password';
  authValue.type = show ? 'text' : 'password';
  document.getElementById('auth-toggle').title = show ? '隐藏输入内容' : '显示输入内容';
  authValue.focus();
});

const themeButton = document.getElementById('btn-theme');
const applyTheme = (light) => {
  document.body.classList.toggle('light', light);
  themeButton.textContent = light ? '🌙' : '☀️';
  storage.set(THEME_KEY, light ? 'light' : 'dark');
};
themeButton.addEventListener('click', () => applyTheme(!document.body.classList.contains('light')));
applyTheme(storage.get(THEME_KEY) === 'light');

boot();
