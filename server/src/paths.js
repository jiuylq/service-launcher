/**
 * 项目路径常量
 * 配置与日志仍保留在项目根目录，保证与旧版本数据完全兼容。
 */
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
const LOG_DIR = path.join(ROOT_DIR, 'logs');
const WEB_DIST_DIR = path.join(ROOT_DIR, 'web', 'dist');

module.exports = { ROOT_DIR, CONFIG_PATH, LOG_DIR, WEB_DIST_DIR };
