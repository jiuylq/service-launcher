/**
 * 端口探活与按端口查找进程
 */
const net = require('net');
const os = require('os');
const { exec } = require('child_process');

const SYS_DIR = (process.env.SystemRoot || 'C:\\Windows') + '\\System32'; // 系统命令目录（某些启动方式 PATH 不含 System32，必须用绝对路径）
const NETSTAT = SYS_DIR + '\\netstat.exe'; // netstat 绝对路径

/**
 * 本机所有 IPv4 地址列表（回环 + 各网卡局域网地址，去重）
 * 服务可能只绑定在某个具体网卡 IP 上而非 127.0.0.1，探活需要覆盖所有地址
 * @returns {string[]} 地址列表
 */
function localHosts() {
  const hosts = ['127.0.0.1'];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const it of ifaces[name] || []) {
      if (it.family === 'IPv4' && !it.internal && !hosts.includes(it.address)) hosts.push(it.address);
    }
  }
  return hosts;
}

/**
 * TCP 端口探活：并发连接本机所有 IPv4 地址（127.0.0.1 + 局域网 IP），任一连通即视为服务已监听
 * @param {number} port 端口号
 * @returns {Promise<boolean>} 是否有服务监听
 */
function checkPort(port) {
  /** 探测单个地址 */
  const probe = (host) => new Promise((resolve) => {
    const sock = net.connect({ port, host });
    sock.setTimeout(800);
    sock.on('connect', () => { sock.destroy(); resolve(true); });
    sock.on('error', () => resolve(false));
    sock.on('timeout', () => { sock.destroy(); resolve(false); });
  });
  return Promise.all(localHosts().map(probe)).then((rs) => rs.some(Boolean));
}

/**
 * 通过 netstat 按端口查找处于 LISTENING 状态的进程 PID（精确匹配端口，去重）
 * @param {number} port 端口号
 * @returns {Promise<number[]>} PID 列表
 */
function findPidByPort(port) {
  return new Promise((resolve) => {
    exec(`"${NETSTAT}" -ano -p tcp`, { windowsHide: true }, (err, stdout) => {
      const pids = new Set();
      if (!err && stdout) {
        const re = new RegExp(`:${port}\\s`);
        for (const line of stdout.split('\n')) {
          if (/LISTENING/.test(line) && re.test(line)) {
            const pid = parseInt(line.trim().split(/\s+/).pop(), 10);
            if (pid) pids.add(pid);
          }
        }
      }
      resolve([...pids]);
    });
  });
}

module.exports = { localHosts, checkPort, findPidByPort, SYS_DIR };
