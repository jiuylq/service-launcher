/**
 * 服务进程管理：启停、状态机、启动前端口检查、就绪轮询、停止兜底强杀
 */
const { spawn } = require('child_process');
const { loadConfig } = require('./config');
const { pushLog, resetLogs } = require('./log-store');
const { broadcast } = require('./events');
const { checkPort, findPidByPort, SYS_DIR } = require('./ports');

const TASKKILL = SYS_DIR + '\\taskkill.exe'; // taskkill 绝对路径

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

/** 全局运行时状态：服务状态 / 进程句柄 / 未换行的日志片段 */
const state = {
  statuses: new Map(),   // id -> { status, pid }
  runners: new Map(),    // id -> { proc, pid, pollTimer, pollCount }
  portBufs: new Map(),   // id -> { out: '', err: '' } 未换行的日志片段
};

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
  resetLogs(id);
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
 * @returns {Promise<boolean|{ok: boolean, status: string}>} 是否执行了停止动作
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
 * 当前所有服务的状态快照（不含端口探活，SSE 建连时立即下发）
 * @returns {Object<string, {status: string, pid: number|null}>}
 */
function getStatusSnapshot() {
  const snapshot = {};
  for (const [id, st] of state.statuses) snapshot[id] = st;
  return snapshot;
}

module.exports = { STATUS, startService, stopService, getStatus, setStatus, getStatusSnapshot };
