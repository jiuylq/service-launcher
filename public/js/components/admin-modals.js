/**
 * 本机专属管理弹窗的 HTML：访问令牌、API Key
 * 只在确认请求来自本机时才挂到页面上；远程页面不会下发这些节点，
 * 因此控制台里也改不出一个「能用的」管理界面（后端接口另有 local_only 校验）。
 */

const TOKENS_MODAL = `
<div class="modal-mask" id="tokens-mask">
  <div class="modal apikeys-modal" id="tokens-modal">
    <div class="modal-head">
      <h2>🔐 访问令牌</h2>
      <button class="icon-btn" data-close title="关闭">✕</button>
    </div>
    <div class="modal-body">
      <p class="login-tip">其他设备打开管理页面时需要输入这里生成的令牌。每把令牌可以单独设置登录有效期，也可以单独吊销；令牌只在创建时显示一次。</p>
      <div class="apikey-create">
        <input id="token-name" maxlength="40" placeholder="用途备注，如: 笔记本浏览器（选填）">
        <select id="token-ttl" class="token-ttl" title="登录有效期：到期后该设备需要重新输入令牌">
          <option value="1">1 天</option>
          <option value="7">7 天</option>
          <option value="30" selected>30 天</option>
          <option value="90">90 天</option>
          <option value="365">365 天</option>
          <option value="0">永久</option>
        </select>
        <button class="btn btn-primary btn-sm" id="btn-token-create">＋ 生成</button>
      </div>
      <div class="apikey-fresh" id="token-fresh" hidden>
        <div class="apikey-fresh-head">新令牌已生成，<b>只显示这一次</b>，请立即复制：</div>
        <div class="apikey-fresh-value">
          <code id="token-fresh-value"></code>
          <button class="btn btn-sm" id="btn-token-copy" title="复制到剪贴板">📋 复制</button>
        </div>
      </div>
      <div class="apikey-list" id="token-list"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-close>关闭</button>
    </div>
  </div>
</div>`;

const API_KEYS_MODAL = `
<div class="modal-mask" id="apikeys-mask">
  <div class="modal apikeys-modal" id="apikeys-modal">
    <div class="modal-head">
      <h2>🔑 API Key</h2>
      <button class="icon-btn" data-close title="关闭">✕</button>
    </div>
    <div class="modal-body">
      <p class="login-tip">API Key 用于第三方程序调用接口，可以创建多把、单独吊销；吊销只影响那一把，不影响页面登录令牌。</p>
      <div class="apikey-create">
        <input id="apikey-name" maxlength="40" placeholder="用途备注，如: 报表脚本（选填）">
        <button class="btn btn-primary btn-sm" id="btn-apikey-create">＋ 生成</button>
      </div>
      <div class="apikey-fresh" id="apikey-fresh" hidden>
        <div class="apikey-fresh-head">新 Key 已生成，<b>只显示这一次</b>，请立即复制：</div>
        <div class="apikey-fresh-value">
          <code id="apikey-fresh-value"></code>
          <button class="btn btn-sm" id="btn-apikey-copy" title="复制到剪贴板">📋 复制</button>
        </div>
      </div>
      <div class="apikey-list" id="apikey-list"></div>
    </div>
    <div class="modal-foot">
      <button class="btn" data-close>关闭</button>
    </div>
  </div>
</div>`;

/**
 * 把两个管理弹窗挂到页面末尾
 * @returns {{tokensMask: HTMLElement, apiKeysMask: HTMLElement}}
 */
export function mountAdminModals() {
  const wrapper = document.createElement('div');
  wrapper.innerHTML = TOKENS_MODAL + API_KEYS_MODAL;
  // 用片段插入，避免多一层容器影响 100% 定位
  document.body.append(...wrapper.children);
  return {
    tokensMask: document.getElementById('tokens-mask'),
    apiKeysMask: document.getElementById('apikeys-mask'),
  };
}
