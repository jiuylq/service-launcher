'use strict';

const os = require('os');
const net = require('net');
const { listTcpConnections } = require('../utils/windows.js');

const HOSTS_TTL = 30 * 1000; // 网卡地址缓存有效期
let hostsCache = { at: 0, hosts: ['127.0.0.1'] };

/**
 * 本机所有 IPv4 地址（回环 + 各网卡局域网地址，去重）
 * 服务可能只绑定在某个具体网卡 IP 上，探活需要覆盖所有地址
 * @returns {string[]}
 */
function localHosts() {
  if (Date.now() - hostsCache.at < HOSTS_TTL) return hostsCache.hosts;
  const hosts = ['127.0.0.1'];
  for (const items of Object.values(os.networkInterfaces())) {
    for (const it of items || []) {
      if (it.family === 'IPv4' && !it.internal && !hosts.includes(it.address)) hosts.push(it.address);
    }
  }
  hostsCache = { at: Date.now(), hosts };
  return hosts;
}

/** 探测单个地址上的端口是否可连通（无论结果如何都保证只结算一次并释放套接字） */
function probe(host, port, timeout) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host });
    let settled = false;
    /** @param {boolean} alive */
    const settle = (alive) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(alive);
    };
    sock.setTimeout(timeout);
    sock.on('connect', () => settle(true));
    sock.on('timeout', () => settle(false));
    sock.on('error', () => settle(false));
    sock.on('close', () => settle(false));
  });
}

/**
 * TCP 端口探活：并发连接本机所有 IPv4 地址，任一连通立即判定为已监听
 * @param {number} port 端口号
 * @param {number} [timeout] 单个地址的超时时间
 * @returns {Promise<boolean>} 是否有服务监听
 */
async function checkPort(port, timeout = 800) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  const hosts = localHosts();
  return new Promise((resolve) => {
    let settled = false;
    let pending = hosts.length;
    /** 任一地址连通 → true；全部失败 → false */
    const settle = (alive) => {
      if (settled) return;
      if (alive) {
        settled = true;
        resolve(true);
      } else if (pending === 0) {
        settled = true;
        resolve(false);
      }
    };
    for (const host of hosts) {
      probe(host, port, timeout).then((alive) => {
        pending -= 1;
        settle(alive);
      });
    }
  });
}

/**
 * 通过 netstat 找出监听指定端口的进程 PID（去重）
 * @param {number} port 端口号
 * @returns {Promise<number[]>} PID 列表
 */
async function findPidsByPort(port) {
  const output = await listTcpConnections();
  const suffix = ':' + port;
  const pids = new Set();
  for (const line of output.split('\n')) {
    // 列格式：协议  本地地址  外部地址  状态  PID
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || cols[3] !== 'LISTENING' || !cols[1].endsWith(suffix)) continue;
    const pid = Number.parseInt(cols[4], 10);
    if (pid > 0) pids.add(pid);
  }
  return [...pids];
}

module.exports = { localHosts, checkPort, findPidsByPort };
