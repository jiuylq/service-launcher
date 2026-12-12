/** 后端返回了非 2xx 状态码；status 为 0 表示网络不可达 */
export class ApiError extends Error {
  /**
   * @param {number} status HTTP 状态码
   * @param {Object|null} data 响应体
   */
  constructor(status, data) {
    super((data && data.error) || (status ? `请求失败（${status}）` : '无法连接到管理服务'));
    this.name = 'ApiError';
    this.status = status;
    this.data = data || null;
  }
}

/**
 * 请求后端 API：非 2xx 一律抛出 ApiError（携带响应体，便于处理 409 冲突等场景）
 * @param {string} url 地址
 * @param {Object} [body] 传入则为 POST 请求体
 * @returns {Promise<any>}
 */
export async function api(url, body) {
  const options = body === undefined
    ? { headers: { Accept: 'application/json' } }
    : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    };

  let response;
  try {
    response = await fetch(url, options);
  } catch (err) {
    throw new ApiError(0, null);
  }

  let data = null;
  try {
    data = await response.json();
  } catch (err) {
    data = null;
  }
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

/** @param {string} url */
export const apiGet = (url) => api(url);

/**
 * @param {string} url
 * @param {Object} [body]
 */
export const apiPost = (url, body = {}) => api(url, body);
