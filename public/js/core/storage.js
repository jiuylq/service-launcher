const PREFIX = 'sl:';

/** localStorage 封装：读写失败（如隐私模式）时静默降级，不影响主流程 */
export const storage = {
  /**
   * @param {string} key 键名
   * @param {*} fallback 读取失败或不存在时的默认值
   */
  get(key, fallback = null) {
    try {
      const value = localStorage.getItem(PREFIX + key);
      return value === null ? fallback : value;
    } catch (err) {
      return fallback;
    }
  },

  /**
   * @param {string} key 键名
   * @param {string} value 值
   */
  set(key, value) {
    try {
      localStorage.setItem(PREFIX + key, value);
    } catch (err) {
      /* 忽略 */
    }
  },
};
