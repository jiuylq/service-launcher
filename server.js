/**
 * Service Launcher - Windows 服务启动管理器（后端）
 * 零第三方依赖：基于 Node 原生模块实现 HTTP API、SSE 实时日志推送、进程管理与端口探活。
 * 启动方式：node server.js（或双击 start.bat），浏览器访问 http://127.0.0.1:3777
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const os = require('os');
const { spawn, exec } = require('child_process');

const HTTP_PORT = 3777; // 管理页面端口
const PUBLIC_DIR = path.join(__dirname, 'public');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const LOG_DIR = path.join(__dirname, 'logs'); // 日志持久化目录（与服务配置同级的 logs 子目录）
const MAX_LOG_LINES = 2000; // 每个服务保留的日志行数上限（环形缓冲）
const SYS_DIR = (process.env.SystemRoot || 'C:\\Windows') + '\\System32'; // 系统命令目录（某些启动方式 PATH 不含 System32，必须用绝对路径）
const TASKKILL = SYS_DIR + '\\taskkill.exe'; // taskkill 绝对路径
const NETSTAT = SYS_DIR + '\\netstat.exe'; // netstat 绝对路径

/** 服务运行状态枚举 */
const STATUS = {
  IDLE: 'idle',           // 未启动
  CHECKING: 'checking',   // 正在做启动前检查
  STARTING: 'starting',   // 启动中（等待端口就绪）
  RUNNING: 'running',     // 运行中（本工具启动）
  ALREADY: 'already',     // 端口已通，服务早已在外部运行
  STOPPING: 'stopping',   // 停止中
  STOPPED: 'stopped',     // 已停止
  FAILED: 'failed',       // 异常退出
};

/** 全局运行时状态：服务状态 / 进程句柄 / 日志缓冲 / SSE 客户端 */
const state = {
  statuses: new Map(),   // id -> { status, pid }
  runners: new Map(),    // id -> { proc, pid, pollTimer, pollCount }
  logs: new Map(),       // id -> [{ ts, stream, line }]
  sseClients: new Set(), // SSE 响应对象集合
  portBufs: new Map(),   // id -> { out: '', err: '' } 未换行的日志片段
};

/**
 * 读取 config.json（不存在时返回空配置；rev 为配置版本号，用于保存冲突检测）
 * @returns {{rev: number, services: Array}} 服务配置列表
 */
function loadConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (!Array.isArray(cfg.services)) cfg.services = [];
    if (typeof cfg.rev !== 'number') cfg.rev = 1;
    return cfg;
  } catch (e) {
    return { rev: 1, services: [] };
  }
}

/**
 * 保存 config.json
 * @param {Object} cfg 完整配置对象
 */
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

/** 配置字段中文名（用于日志展示变更明细） */
const CFG_FIELD_LABELS = { type: '类型', name: '名称', cwd: '目录', command: '启动命令', port: '端口', stopCommand: '停止命令' };

/**
 * 配置字段显示值（空值统一显示为 (空)；type 字段显示中文名）
 * @param {*} v 字段值
 * @param {string} [k] 字段名（用于 type 特殊映射）
 * @returns {string}
 */
function cfgVal(v, k) {
  if (k === 'type') return v === 'command' ? '执行命令' : '服务';
  return v === null || v === undefined || v === '' ? '(空)' : String(v);
}

/**
 * 把配置变更明细逐字段写入服务日志（旧值 → 新值；新增服务则列出全部字段）
 * @param {Object|null} oldSvc 修改前的配置（null 表示新增服务）
 * @param {Object} newSvc 修改后的配置
 */
function logConfigChange(oldSvc, newSvc) {
  if (!oldSvc) {
    pushLog(newSvc.id, 'system', `⚙️ 新增服务配置「${newSvc.name}」:`);
    for (const k of Object.keys(CFG_FIELD_LABELS)) {
      pushLog(newSvc.id, 'system', `   • ${CFG_FIELD_LABELS[k]}: ${cfgVal(newSvc[k], k)}`);
    }
    return;
  }
  const changes = [];
  for (const k of Object.keys(CFG_FIELD_LABELS)) {
    if (cfgVal(oldSvc[k], k) !== cfgVal(newSvc[k], k)) {
      changes.push(`   • ${CFG_FIELD_LABELS[k]}: ${cfgVal(oldSvc[k], k)} → ${cfgVal(newSvc[k], k)}`);
    }
  }
  if (!changes.length) {
    pushLog(newSvc.id, 'system', '⚙️ 配置已保存（内容无实际变更）');
    return;
  }
  pushLog(newSvc.id, 'system', `⚙️ 配置更新「${newSvc.name}」，变更 ${changes.length} 项:`);
  for (const c of changes) pushLog(newSvc.id, 'system', c);
}

/**
 * 向某个服务追加日志（内存缓冲 + SSE 广播 + 落盘到 logs/<id>.log 持久化）
 * @param {string} id 服务 id
 * @param {string} stream 来源（stdout/stderr/system）
 * @param {string} line 日志行
 */
function pushLog(id, stream, line) {
  if (!state.logs.has(id)) state.logs.set(id, []);
  const buf = state.logs.get(id);
  buf.push({ ts: Date.now(), stream, line });
  if (buf.length > MAX_LOG_LINES) buf.splice(0, buf.length - MAX_LOG_LINES);
  broadcast({ type: 'log', id, stream, line });
  // 持久化：追加写入 logs/<id>.log（文件名替换 Windows 非法字符）
  const ts = new Date().toLocaleString('sv-SE'); // YYYY-MM-DD HH:mm:ss
  const safeId = String(id).replace(/[\\/:*?"<>|]/g, '_');
  fs.appendFile(path.join(LOG_DIR, safeId + '.log'), `[${ts}][${stream}] ${line}\n`, 'utf8', () => {});
}

/**
 * 处理子进程输出的 chunk：按行拆分，行尾不完整部分暂存到缓冲区
 * @param {string} id 服务 id
 * @param {string} stream stdout / stderr
 * @param {Buffer} chunk 输出块
 */
function handleChunk(id, stream, chunk) {
  if (!state.portBufs.has(id)) state.portBufs.set(id, { out: '', err: '' });
  const bufs = state.portBufs.get(id);
  const key = stream === 'out' ? 'out' : 'err';
  bufs[key] += chunk.toString('utf8');
  const lines = bufs[key].split(/\r?\n/);
  bufs[key] = lines.pop(); // 最后一行可能不完整，留待下次
  for (const line of lines) {
    if (line.trim()) pushLog(id, stream, line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''));
  }
}

/**
 * 子进程退出时冲刷残留的未换行日志
 * @param {string} id 服务 id
 */
function flushBuf(id) {
  const bufs = state.portBufs.get(id);
  if (!bufs) return;
  for (const key of ['out', 'err']) {
    if (bufs[key] && bufs[key].trim()) pushLog(id, key, bufs[key]);
    bufs[key] = '';
  }
}

/**
 * 设置服务状态并广播
 * @param {string} id 服务 id
 * @param {string} status STATUS 枚举值
 * @param {number|null} pid 进程号
 */
function setStatus(id, status, pid = null) {
  state.statuses.set(id, { status, pid });
  broadcast({ type: 'status', id, status, pid });
}

/**
 * 获取单个服务的实时状态（含端口探活结果）
 * 端口在线即视为服务已在运行：launcher 重启等丢失进程信息的场景下自动纠正显示
 * @param {string} id 服务 id
 * @returns {Promise<Object>} 状态对象
 */
async function getStatus(id) {
  const svc = loadConfig().services.find((s) => s.id === id);
  const st = state.statuses.get(id) || { status: STATUS.IDLE, pid: null };
  const portLive = svc && svc.port ? await checkPort(svc.port) : false;
  let status = st.status;
  if (portLive && [STATUS.IDLE, STATUS.STOPPED, STATUS.FAILED].includes(st.status)) {
    status = STATUS.ALREADY; // 端口在线但本工具未持有进程 → 服务实际已在运行
  }
  return { id, status, pid: st.pid, port: svc ? svc.port : null, portLive };
}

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
 * 启动后轮询端口直到就绪：端口通了 → RUNNING；超时则按进程是否存活兜底
 * @param {string} id 服务 id
 * @param {Object} svc 服务配置
 */
function pollPortUntilReady(id, svc) {
  const runner = state.runners.get(id);
  if (!runner) return;
  runner.pollCount = (runner.pollCount || 0) + 1;
  checkPort(svc.port).then((alive) => {
    const cur = state.runners.get(id);
    if (!cur) return; // 进程已退出或已停止，放弃轮询
    if (alive) {
      clearTimeout(cur.pollTimer);
      setStatus(id, STATUS.RUNNING, cur.pid);
      pushLog(id, 'system', `✅ 端口 ${svc.port} 已监听，服务启动成功 (PID: ${cur.pid})`);
      return;
    }
    if (cur.pollCount >= 80) { // 约 2 分钟仍未就绪：进程还活着则视为运行中
      const stillAlive = cur.proc.exitCode === null && !cur.proc.killed;
      setStatus(id, stillAlive ? STATUS.RUNNING : STATUS.FAILED, cur.pid);
      if (stillAlive) pushLog(id, 'system', `⚠️ 端口 ${svc.port} 长时间未就绪，进程仍在运行，请检查日志`);
      return;
    }
    cur.pollTimer = setTimeout(() => pollPortUntilReady(id, svc), 1500);
  });
}

/**
 * 启动单个服务：先端口探活（已运行则跳过），再 spawn 并轮询端口确认就绪
 * @param {string} id 服务 id
 * @returns {Promise<{ok: boolean, status: string}>} 启动结果
 */
async function startService(id) {
  const svc = loadConfig().services.find((s) => s.id === id);
  if (!svc) return { ok: false, status: 'not_found' };
  const isCmd = svc.type === 'command'; // 命令任务：一次性执行，不做端口检查/轮询
  if (state.runners.has(id)) {
    pushLog(id, 'system', isCmd ? '该命令正在执行中，请等待完成' : '该服务已由本工具启动，无需重复启动');
    return { ok: true, status: state.statuses.get(id)?.status || STATUS.RUNNING };
  }

  // 1) 启动前检查：端口是否已被占用（说明服务可能已在运行）；命令任务跳过
  setStatus(id, STATUS.CHECKING);
  if (svc.port) {
    pushLog(id, 'system', `🔍 启动前检查：探测端口 ${svc.port} ...`);
    const alive = await checkPort(svc.port);
    if (alive) {
      setStatus(id, STATUS.ALREADY);
      pushLog(id, 'system', `⛔ 端口 ${svc.port} 已被占用，检测到服务已在运行，跳过启动（如需重启请先停止）`);
      return { ok: true, status: STATUS.ALREADY };
    }
    pushLog(id, 'system', `✔ 端口 ${svc.port} 空闲，开始启动...`);
  } else if (isCmd) {
    pushLog(id, 'system', '⚡ 命令任务：无端口检测，直接执行...');
  } else {
    pushLog(id, 'system', '🔍 该服务未配置端口，跳过启动前检查，直接启动...');
  }

  // 2) spawn 启动（shell:true 以支持 pnpm.cmd / nginx.exe 等命令）
  // 新一轮启动：清空内存日志缓冲（页面只显示本轮日志，文件日志继续追加历史）
  state.logs.set(id, []);
  pushLog(id, 'system', `▶ ────── ${isCmd ? '执行命令' : '新一轮服务启动'} ──────`);
  setStatus(id, STATUS.STARTING);
  let proc;
  try {
    proc = spawn(svc.command, { cwd: svc.cwd, shell: true, windowsHide: true });
  } catch (e) {
    setStatus(id, STATUS.FAILED);
    pushLog(id, 'system', `❌ 启动失败: ${e.message}`);
    return { ok: false, status: STATUS.FAILED };
  }
  const pid = proc.pid;
  state.runners.set(id, { proc, pid, pollCount: 0 });
  pushLog(id, 'system', `▶ 已执行: ${svc.command}  (PID: ${pid})`);

  proc.stdout.on('data', (c) => handleChunk(id, 'out', c));
  proc.stderr.on('data', (c) => handleChunk(id, 'err', c));
  proc.on('error', (e) => {
    pushLog(id, 'system', `❌ 进程错误: ${e.message}`);
    state.runners.delete(id);
    setStatus(id, STATUS.FAILED);
  });
  proc.on('exit', (code) => {
    const runner = state.runners.get(id);
    if (runner && runner.pollTimer) clearTimeout(runner.pollTimer);
    state.runners.delete(id);
    flushBuf(id);
    const prev = state.statuses.get(id)?.status;
    if (prev === STATUS.STOPPING) {
      setStatus(id, STATUS.STOPPED);
      pushLog(id, 'system', `■ 服务已停止 (PID: ${pid})`);
      return;
    }
    // 守护进程检测：启动命令已退出但端口仍在线（如 npx w2 start 的后台 daemon）
    const svcNow = loadConfig().services.find((s) => s.id === id);
    if (svcNow && svcNow.port) {
      checkPort(svcNow.port).then((alive) => {
        if (alive) {
          setStatus(id, STATUS.ALREADY);
          pushLog(id, 'system', 'ℹ️ 启动命令已退出，但端口仍在线——服务以守护进程方式在后台运行');
        } else {
          setStatus(id, code === 0 ? STATUS.STOPPED : STATUS.FAILED);
          pushLog(id, 'system', code === 0 ? '■ 进程已退出 (code 0)' : `⚠️ 进程异常退出 (code ${code})`);
        }
      });
    } else if (svcNow && svcNow.type === 'command') {
      // 命令任务：无端口概念，按退出码判定完成/失败
      setStatus(id, code === 0 ? STATUS.STOPPED : STATUS.FAILED);
      pushLog(id, 'system', code === 0 ? `■ 命令执行完成 (code 0, PID: ${pid})` : `⚠️ 命令执行失败 (code ${code}, PID: ${pid})`);
    } else {
      setStatus(id, code === 0 ? STATUS.STOPPED : STATUS.FAILED);
      pushLog(id, 'system', code === 0 ? '■ 进程已退出 (code 0)' : `⚠️ 进程异常退出 (code ${code})`);
    }
  });

  // 3) 就绪确认：配了端口 → 轮询端口；未配端口 → 1 秒后存活即运行中
  if (svc.port) {
    state.runners.get(id).pollTimer = setTimeout(() => pollPortUntilReady(id, svc), 800);
  } else {
    setTimeout(() => {
      const cur = state.runners.get(id);
      if (cur && cur.pid === pid && cur.proc.exitCode === null) setStatus(id, STATUS.RUNNING, pid);
    }, 1000);
  }
  return { ok: true, status: STATUS.STARTING };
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

/**
 * 按端口查找监听进程并 taskkill 强制结束（停止兜底方案）
 * @param {string} id 服务 id（用于日志）
 * @param {Object} svc 服务配置
 * @returns {Promise<number[]>} 被执行强杀的 PID 列表
 */
async function killByPort(id, svc) {
  if (!svc.port) return [];
  const pids = await findPidByPort(svc.port);
  if (!pids.length) {
    pushLog(id, 'system', `⚠️ 未找到占用端口 ${svc.port} 的进程`);
    return [];
  }
  pushLog(id, 'system', `⚠️ 按端口 ${svc.port} 定位到进程 PID: ${pids.join(', ')}，强制结束...`);
  for (const pid of pids) spawn(`"${TASKKILL}" /PID ${pid} /T /F`, { shell: true, windowsHide: true });
  return pids;
}

/**
 * 停止后延迟复查：端口已释放 → STOPPED；仍在线 → 按端口强杀兜底后二次复查并回报结果
 * @param {string} id 服务 id
 * @param {Object} svc 服务配置
 */
async function verifyStopped(id, svc) {
  if (!svc || !svc.port) { // 未配端口：无法探活，直接置为已停止
    setStatus(id, STATUS.STOPPED);
    pushLog(id, 'system', '■ 停止指令已下发');
    return;
  }
  if (!(await checkPort(svc.port))) {
    setStatus(id, STATUS.STOPPED);
    pushLog(id, 'system', `■ 端口 ${svc.port} 已释放，服务已停止`);
    return;
  }
  // 端口仍被占用：按端口强杀兜底
  await killByPort(id, svc);
  setTimeout(async () => {
    const still = await checkPort(svc.port);
    setStatus(id, still ? STATUS.ALREADY : STATUS.STOPPED);
    pushLog(id, 'system', still
      ? `⚠️ 端口 ${svc.port} 仍被占用，请手动检查进程`
      : `■ 端口 ${svc.port} 已释放，服务已停止`);
  }, 2500);
}

/**
 * 停止单个服务（三级策略确保可靠停止）：
 * 1) 本工具启动的进程 → taskkill /PID /T /F 杀进程树
 * 2) 配置了 stopCommand（如 npx w2 stop / nginx.exe -s stop）→ 优先执行
 * 3) 兜底：netstat 按端口定位 PID → taskkill 强杀
 * 停止动作后延迟复查端口，未释放则自动兜底强杀
 * @param {string} id 服务 id
 * @returns {Promise<boolean>} 是否执行了停止动作
 */
async function stopService(id) {
  const svc = loadConfig().services.find((s) => s.id === id);
  if (!svc) return false;
  if (svc.type === 'command') {
    // 命令任务是一次性执行，无停止概念
    pushLog(id, 'system', 'ℹ️ 命令任务无需停止');
    return { ok: false, status: 'command' };
  }
  const runner = state.runners.get(id);
  setStatus(id, STATUS.STOPPING);

  if (runner) {
    pushLog(id, 'system', `⏹ 正在终止进程树 (PID: ${runner.pid})...`);
    spawn(`"${TASKKILL}" /PID ${runner.pid} /T /F`, { shell: true, windowsHide: true });
  } else if (svc.stopCommand) {
    pushLog(id, 'system', `⏹ 服务非本工具直接持有进程，执行停止命令: ${svc.stopCommand}`);
    spawn(svc.stopCommand, { cwd: svc.cwd, shell: true, windowsHide: true });
  } else {
    pushLog(id, 'system', '⏹ 服务非本工具直接持有进程，按端口查找并强制结束进程...');
    await killByPort(id, svc);
  }

  // 停止动作下发后延迟复查端口，确保服务真正停下
  setTimeout(() => verifyStopped(id, svc), 3000);
  return true;
}

/**
 * SSE 广播：向所有连接的浏览器客户端推送事件
 * @param {Object} evt 事件对象
 */
function broadcast(evt) {
  const data = `data: ${JSON.stringify(evt)}\n\n`;
  for (const res of state.sseClients) {
    try { res.write(data); } catch (e) { /* 客户端已断开则忽略 */ }
  }
}

/**
 * 读取 HTTP 请求的 JSON body
 * @param {http.IncomingMessage} req 请求对象
 * @returns {Promise<Object>} 解析后的 JSON
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch (e) { reject(e); }
    });
  });
}

/**
 * 发送 JSON 响应
 * @param {http.ServerResponse} res 响应对象
 * @param {number} code HTTP 状态码
 * @param {*} data 数据
 */
function sendJson(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

/**
 * 解析静态文件的 MIME 类型
 * @param {string} ext 扩展名
 * @returns {string} MIME 类型
 */
function mimeOf(ext) {
  const map = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
  return map[ext] || 'application/octet-stream';
}

/**
 * HTTP 请求分发：静态资源 + REST API + SSE
 * @param {http.IncomingMessage} req 请求
 * @param {http.ServerResponse} res 响应
 */
async function handleRequest(req, res) {
  const url = req.url.split('?')[0];

  // ---- SSE 实时事件流 ----
  if (url === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write('retry: 2000\n\n');
    state.sseClients.add(res);
    // 连接建立即推送当前全量状态
    const snapshot = {};
    for (const [id, st] of state.statuses) snapshot[id] = st;
    res.write(`data: ${JSON.stringify({ type: 'init', statuses: snapshot })}\n\n`);
    req.on('close', () => state.sseClients.delete(res));
    return;
  }

  // ---- 静态文件 ----
  if (req.method === 'GET' && !url.startsWith('/api/')) {
    let file = url === '/' ? '/index.html' : url;
    const fp = path.join(PUBLIC_DIR, path.normalize(file));
    if (fp.startsWith(PUBLIC_DIR) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      res.writeHead(200, { 'Content-Type': mimeOf(path.extname(fp)) });
      res.end(fs.readFileSync(fp));
    } else {
      res.writeHead(404); res.end('Not Found');
    }
    return;
  }

  // ---- API 路由 ----
  try {
    if (req.method === 'GET' && url === '/api/config') {
      return sendJson(res, 200, loadConfig());
    }

    if (req.method === 'GET' && url === '/api/meta') {
      return sendJson(res, 200, { configPath: CONFIG_PATH, logDir: LOG_DIR });
    }

    if (req.method === 'GET' && url === '/api/logs') {
      const id = new URL(req.url, 'http://x').searchParams.get('id');
      return sendJson(res, 200, state.logs.get(id) || []);
    }

    if (req.method === 'GET' && url === '/api/status') {
      const cfg = loadConfig();
      const list = await Promise.all(cfg.services.map((s) => getStatus(s.id)));
      return sendJson(res, 200, list);
    }

    // 保存/更新单个服务（不做整体覆盖，避免冲掉配置文件里的其他改动）
    // rev 不匹配时返回 409 + 最新配置，前端自动重新加载，防止旧页面数据覆盖新配置
    if (req.method === 'POST' && url === '/api/config/service') {
      const body = await readBody(req);
      const svc = body && body.service;
      if (!svc || !svc.id || !svc.name || !svc.cwd || !svc.command) {
        return sendJson(res, 400, { error: '配置不完整：id/name/cwd/command 必填' });
      }
      const cfg = loadConfig();
      if (body.rev != null && body.rev !== cfg.rev) {
        return sendJson(res, 409, Object.assign({ error: '配置已被外部修改，请基于最新配置重试' }, cfg));
      }
      const norm = { id: svc.id, type: svc.type === 'command' ? 'command' : 'service', name: svc.name, cwd: svc.cwd, command: svc.command, port: svc.port || null, stopCommand: svc.stopCommand || null, checked: false };
      const i = cfg.services.findIndex((s) => s.id === svc.id);
      const oldSvc = i >= 0 ? cfg.services[i] : null;
      if (i >= 0) cfg.services[i] = norm; else cfg.services.push(norm);
      cfg.rev = (cfg.rev || 0) + 1;
      saveConfig(cfg);
      logConfigChange(oldSvc, norm); // 日志记录逐字段变更明细
      broadcast({ type: 'config-saved', id: svc.id });
      return sendJson(res, 200, cfg);
    }

    // 删除单个服务
    if (req.method === 'POST' && url === '/api/config/delete') {
      const body = await readBody(req);
      const cfg = loadConfig();
      if (body.rev != null && body.rev !== cfg.rev) {
        return sendJson(res, 409, Object.assign({ error: '配置已被外部修改，请基于最新配置重试' }, cfg));
      }
      const del = cfg.services.find((s) => s.id === body.id); // 先取出待删服务用于日志记录
      cfg.services = cfg.services.filter((s) => s.id !== body.id);
      cfg.rev = (cfg.rev || 0) + 1;
      saveConfig(cfg);
      if (del) {
        pushLog(del.id, 'system', `🗑️ 服务「${del.name}」已从配置中删除 (命令: ${cfgVal(del.command)}, 目录: ${cfgVal(del.cwd)})`);
      }
      broadcast({ type: 'config-saved', id: body.id });
      return sendJson(res, 200, cfg);
    }

    if (req.method === 'POST' && url === '/api/start') {
      const { id } = await readBody(req);
      const r = await startService(id);
      return sendJson(res, r.ok ? 200 : 404, r);
    }

    if (req.method === 'POST' && url === '/api/stop') {
      const { id } = await readBody(req);
      const ok = await stopService(id);
      return sendJson(res, ok ? 200 : 404, { ok });
    }

    if (req.method === 'POST' && url === '/api/start-batch') {
      const { ids } = await readBody(req);
      if (!Array.isArray(ids) || !ids.length) return sendJson(res, 400, { error: 'ids 不能为空' });
      // 批量启动：并行启动，逐个完成后推进整体进度
      broadcast({ type: 'progress', total: ids.length, done: 0, text: `开始启动 ${ids.length} 个服务...` });
      let done = 0;
      await Promise.all(ids.map(async (id) => {
        await startService(id);
        done += 1;
        broadcast({ type: 'progress', total: ids.length, done, text: `已完成 ${done}/${ids.length}` });
      }));
      broadcast({ type: 'progress', total: ids.length, done, text: `全部启动流程结束 (${done}/${ids.length})`, finished: true });
      return sendJson(res, 200, { ok: true });
    }

    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
}

/** 入口：创建日志目录、启动 HTTP 服务并打印访问地址 */
fs.mkdirSync(LOG_DIR, { recursive: true }); // 确保日志目录存在（与配置文件同级）
const server = http.createServer(handleRequest);
server.on('error', (err) => {
  // 端口被占用 = 已有实例在运行，明确报错退出，避免出现多个实例互相干扰
  if (err.code === 'EADDRINUSE') {
    console.error('✗ 端口 3777 已被占用：Service Launcher 已经在运行，请勿重复启动（浏览器打开 http://127.0.0.1:3777 即可）。');
    process.exit(1);
  }
  throw err;
});
server.listen(HTTP_PORT, () => {
  // 不绑定具体地址 = 监听本机所有网卡，局域网内其他设备可通过本机 IP 访问管理页面
  const lanIps = localHosts().filter((h) => h !== '127.0.0.1');
  console.log('==============================================');
  console.log('  ⚡ Service Launcher 已启动');
  console.log(`  ➜ 本机访问: http://127.0.0.1:${HTTP_PORT}`);
  if (lanIps.length) console.log(`  ➜ 局域网访问: http://${lanIps.join(` 或 http://`)}:${HTTP_PORT}`);
  console.log(`  ➜ 配置文件: ${CONFIG_PATH}`);
  console.log(`  ➜ 日志目录: ${LOG_DIR}`);
  console.log('  ➜ Ctrl+C 退出管理页面（不影响已启动的服务）');
  console.log('==============================================');
});
