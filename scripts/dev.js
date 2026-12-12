/**
 * 开发模式启动器：同时运行 Express 后端（--watch）与 Vite 前端
 *
 * 不依赖 concurrently / cmd.exe，直接使用当前 Node 可执行文件启动子进程，
 * 避免某些环境 PATH 缺少 System32 时无法 spawn cmd.exe 的问题。
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const SYS_DIR = (process.env.SystemRoot || 'C:\\Windows') + '\\System32';

// 补充 System32，保证后端 spawn 的 ng/pnpm 等命令能找到系统工具
const env = {
  ...process.env,
  PATH: [process.env.PATH, SYS_DIR].filter(Boolean).join(';'),
};

/** 子进程列表与退出状态 */
const children = [];
let shuttingDown = false;

/**
 * 启动一个子进程并转发输出
 * @param {string} name 日志前缀
 * @param {string[]} args Node 参数
 * @param {string} cwd 工作目录
 */
function run(name, args, cwd) {
  const child = spawn(process.execPath, args, { cwd, env, windowsHide: true, stdio: 'inherit' });
  child.on('exit', (code) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[${name}] 已退出 (code ${code ?? 0})，正在停止其余进程...`);
    shutdown();
    process.exitCode = code ?? 0;
  });
  children.push(child);
}

/** 停止所有子进程 */
function shutdown() {
  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill();
      } catch (e) {
        // 忽略已退出的进程
      }
    }
  }
}

// 后端入口（--watch 文件变更自动重启）
run('server', ['--watch', path.join(ROOT, 'server', 'src', 'index.js')], ROOT);

// Vite 入口（兼容依赖被提升到根目录或留在 web/node_modules 两种情况）
const viteBin = [
  path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
  path.join(WEB_DIR, 'node_modules', 'vite', 'bin', 'vite.js'),
].find((file) => fs.existsSync(file));

if (!viteBin) {
  console.error('✗ 未找到 vite，请先在项目根目录执行 npm install');
  shutdown();
  process.exit(1);
}
run('web', [viteBin], WEB_DIR);

// Ctrl+C 时统一清理
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    shuttingDown = true;
    shutdown();
    process.exit(0);
  });
}
