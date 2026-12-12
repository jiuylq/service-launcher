'use strict';

/**
 * 带 HTTP 状态码的业务异常：路由层直接抛出，由统一错误中间件转换成响应。
 * extra 里的字段会合并进响应 JSON（例如 409 冲突时附带最新配置）。
 */
class ApiError extends Error {
  /**
   * @param {number} status HTTP 状态码
   * @param {string} message 提示文案
   * @param {Object|null} [extra] 需要一并返回的字段
   */
  constructor(status, message, extra = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.extra = extra;
  }

  static badRequest(message) {
    return new ApiError(400, message);
  }

  static notFound(message) {
    return new ApiError(404, message);
  }

  static conflict(message, extra) {
    return new ApiError(409, message, extra);
  }
}

module.exports = { ApiError };
