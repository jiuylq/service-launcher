import { apiGet } from './api.js';

const TOKEN_QUERY = 'token';
const UNAUTHORIZED = 401;
const MAX_TIMER = 2147483000; // setTimeout 的上限（毫秒）
const CHECK_INTERVAL = 600000; // 每 10 分钟确认一次登录态，覆盖「刷新页面后 Cookie 静默过期」的情况

/**
 * 访问会话：判断当前设备是否已获得访问权限，必要时唤起登录弹窗
 *
 * 后端约定：未启用访问控制，或当前设备已登录时，/api/health 正常返回；
 * 需要凭证而未登录时返回 401。
 * @param {{open: (initialToken?: string) => Promise<void>, isOpen: () => boolean, getLastMaxAge: () => number}} login 登录弹窗
 */
export function createSession(login) {
  let timer = null; // 「登录有效期到期」后主动检查登录态的定时器
  let watch = null; // 周期性检查登录态的定时器（只需一个）

  /** 每 10 分钟确认一次：登录态失效时自动重新弹出登录框 */
  function startWatch() {
    if (watch) return;
    watch = setInterval(() => {
      if (login.isOpen()) return;
      isAuthorized()
        .then((ok) => { if (!ok) loginIfNeeded().catch(() => {}); })
        .catch(() => {});
    }, CHECK_INTERVAL);
  }

  /** 登录成功后按 Cookie 的保留时长安排一次复查：到期时后端会返回 401，于是重新弹出登录框 */
  function scheduleExpiry() {
    clearTimeout(timer);
    const seconds = Number(login.getLastMaxAge());
    if (!(seconds > 0)) return;
    timer = setTimeout(() => {
      timer = null;
      if (!login.isOpen()) loginIfNeeded().catch(() => {});
    }, Math.min((seconds + 30) * 1000, MAX_TIMER)); // 多等 30 秒，确保浏览器的 Cookie 已真正失效
  }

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
    scheduleExpiry();
    startWatch();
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
    if (!(await isAuthorized())) {
      await login.open(token);
      scheduleExpiry();
    }
    startWatch();
    return isAuthorized();
  }

  return { ensure, isAuthorized, relogin: loginIfNeeded };
}
