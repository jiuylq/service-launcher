'use strict';

const path = require('path');
const { spawn, execFile } = require('child_process');

// 某些启动方式下 PATH 不含 System32，系统命令必须使用绝对路径
const SYS_DIR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const TASKKILL = path.join(SYS_DIR, 'taskkill.exe');
const NETSTAT = path.join(SYS_DIR, 'netstat.exe');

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

module.exports = { TASKKILL, NETSTAT, runHidden, killTree, listTcpConnections };
