'use strict';

const path = require('path');
const fs = require('fs');
const { spawn, execFile } = require('child_process');

// 某些启动方式下 PATH 不含 System32，系统命令必须使用绝对路径
const SYS_DIR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const WIN_DIR = path.join(process.env.SystemRoot || 'C:\\Windows');
const TASKKILL = path.join(SYS_DIR, 'taskkill.exe');
const NETSTAT = path.join(SYS_DIR, 'netstat.exe');
const EXPLORER = path.join(WIN_DIR, 'explorer.exe');

/**
 * 执行一条 shell 命令（不等待结束，用于启动服务、执行停止命令）
 * shell: true 以支持 pnpm.cmd / npx / nginx.exe 等命令
 * @param {string} command 命令
 * @param {string} cwd 工作目录
 * @returns {import('child_process').ChildProcess}
 */
function runHidden(command, cwd) {
  return spawn(command, { cwd, shell: true, windowsHide: true });
}

/**
 * 结束进程树（taskkill /PID /T /F）
 * @param {number} pid 进程号
 * @returns {Promise<boolean>} 是否执行成功
 */
function killTree(pid) {
  return new Promise((resolve) => {
    execFile(TASKKILL, ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (err) => resolve(!err));
  });
}

/**
 * 获取本机全部 TCP 连接表（netstat -ano -p tcp）
 * @returns {Promise<string>} 命令输出；执行失败时返回空字符串
 */
function listTcpConnections() {
  return new Promise((resolve) => {
    execFile(NETSTAT, ['-ano', '-p', 'tcp'], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      resolve(err ? '' : stdout || '');
    });
  });
}

/**
 * 在资源管理器中打开指定目录（目录不存在时先创建）
 * @param {string} dir 目录路径
 * @param {string} [explorerPath] 资源管理器程序路径（仅用于测试时替换）
 * @returns {Promise<boolean>} 是否成功拉起资源管理器
 */
function openFolder(dir, explorerPath = EXPLORER) {
  return new Promise((resolve) => {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      resolve(false);
      return;
    }
    // 资源管理器独立于管理页面运行：分离进程、不接管输出，避免随本工具一起被结束
    const child = spawn(explorerPath, [dir], { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}

module.exports = { TASKKILL, NETSTAT, EXPLORER, runHidden, killTree, listTcpConnections, openFolder };
