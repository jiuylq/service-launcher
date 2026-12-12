import { apiGet } from './api.js';

const TOKEN_QUERY = 'token';
const UNAUTHORIZED = 401;

/**
 * 访问会话：判断当前设备是否已获得访问权限，必要时唤起登录弹窗
 *
 * 后端约定：未启用访问令牌，或当前设备已登录时，/api/health 正常返回；
 * 需要令牌而未登录时返回 401。
 * @param {{open: (initialToken?: string) => Promise<void>, isOpen: () => boolean}} login 登录弹窗
 */
export function createSession(login) {
  /** @returns {Promise<boolean>} 当前设备是否已具备访问权限 */
  async function isAuthorized() {
    try {
      await apiGet('/api/health');
      return true;
    } catch (err) {
      return err.status !== UNAUTHORIZED;
    }
  }

  /** 需要登录时弹出登录框并等待其关闭；成功返回 true */
  async function loginIfNeeded() {
    if (await isAuthorized()) return true;
    if (!login.isOpen()) await login.open();
    return isAuthorized();
  }

  /** 取出地址栏中的 ?token= 参数并从地址栏移除（避免令牌留在历史记录里） */
  function takeTokenFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get(TOKEN_QUERY);
    if (token === null) return '';
    params.delete(TOKEN_QUERY);
    const query = params.toString();
    window.history.replaceState(null, '', query ? `${window.location.pathname}?${query}` : window.location.pathname);
    return token;
  }

  /**
   * 页面初始化时确保已获得访问权限：
   * 支持通过 http://<ip>:<port>/?token=<令牌> 直接带入令牌登录
   * @returns {Promise<boolean>}
   */
  async function ensure() {
    const token = takeTokenFromUrl();
    if (await isAuthorized()) return true;
    await login.open(token);
    return isAuthorized();
  }

  return { ensure, isAuthorized, relogin: loginIfNeeded };
}
