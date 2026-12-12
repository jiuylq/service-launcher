'use strict';

const { STATUS, TIMING } = require('../config/constants');
const { TYPE_COMMAND } = require('./config-store');
const { LineSplitter } = require('../utils/line-splitter');
const { runHidden, killTree } = require('../utils/windows');
const { checkPort, findPidsByPort } = require('./port-probe');

const PORT_CAN_REVIVE = [STATUS.IDLE, STATUS.STOPPED, STATUS.FAILED];
/** 批量启动时视为「已有结论」的状态：已就绪、已在运行、已结束、失败 */
const SETTLED_STATES = new Set([STATUS.RUNNING, STATUS.ALREADY, STATUS.STOPPED, STATUS.FAILED]);
/** 视为「正在运行」的状态 */
const ACTIVE_STATES = new Set([STATUS.CHECKING, STATUS.STARTING, STATUS.RUNNING, STATUS.ALREADY, STATUS.STOPPING]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 服务管理器：负责服务的启动、停止、重启、批量编排与状态维护
 * @param {Object} deps
 * @param {import('./config-store')} deps.configStore 配置存储
 * @param {import('./log-store').LogStore} deps.logStore 日志存储
 * @param {import('./event-bus').EventBus} deps.bus SSE 事件总线
 */
function createServiceManager({ configStore, logStore, bus, timing = TIMING }) {
  /** @type {Map<string, {status: string, pid: number|null}>} 服务状态 */
  const statuses = new Map();
  /** @type {Map<string, {proc: import('child_process').ChildProcess, pid: number, pollTimer: object|null, readyTimer: object|null, pollCount: number, splitter: Object}} */
  const runners = new Map(); // 本工具持有的进程
  /** 正在执行启动流程的服务 id（启动流程中有异步等待，用于防止并发重复启动） */
  const starting = new Set();
  /** 停止后的复查定时器：服务被重新启动时需要取消，避免旧的复查干扰新一轮运行 */
  const stopTimers = new Map();

  const systemLog = (id, line) => logStore.append(id, 'system', line);
  const findService = (id) => configStore.get().services.find((s) => s.id === id) || null;

  /**
   * 更新服务状态并广播
   * @param {string} id 服务 id
   * @param {string} status STATUS 枚举值
   * @param {number|null} [pid] 进程号
   */
  function setStatus(id, status, pid = null) {
    statuses.set(id, { status, pid });
    bus.broadcast({ type: 'status', id, status, pid });
  }

  /** 取消指定服务尚未执行的停止复查 */
  function clearStopTimers(id) {
    const timer = stopTimers.get(id);
    if (timer) clearTimeout(timer);
    stopTimers.delete(id);
  }

  /**
   * 获取单个服务的实时状态（含端口探活）
   * 端口在线即视为服务已在运行：launcher 重启等丢失进程信息的场景下自动纠正显示
   * @param {string} id 服务 id
   * @returns {Promise<{id: string, status: string, pid: number|null, port: number|null, portLive: boolean}>}
   */
  async function getStatus(id) {
    const svc = findService(id);
    const current = statuses.get(id) || { status: STATUS.IDLE, pid: null };
    const port = svc && svc.port ? svc.port : null;
    const portLive = port ? await checkPort(port, timing.PORT_PROBE_TIMEOUT) : false;
    let status = current.status;

    if (!runners.has(id)) {
      if (portLive && PORT_CAN_REVIVE.includes(status)) status = STATUS.ALREADY; // 端口在线但本工具未持有进程
      else if (!portLive && status === STATUS.ALREADY) status = STATUS.STOPPED; // 外部/守护进程已退出
    }
    return { id, status, pid: current.pid, port, portLive };
  }

  /** @returns {Promise<Object[]>} 全部服务的实时状态 */
  async function getStatuses() {
    const services = configStore.get().services;
    return Promise.all(services.map((svc) => getStatus(svc.id)));
  }

  /** @returns {Object} 全部服务的当前状态快照（供 SSE 初始化） */
  function snapshot() {
    return Object.fromEntries(statuses);
  }

  /** 启动后轮询端口直到就绪：端口通了 → RUNNING；超时则按进程是否存活兜底 */
  function pollUntilReady(id, svc, run) {
    const current = runners.get(id);
    if (!current || current !== run) return; // 进程已退出或已被新一轮启动替换
    run.pollCount += 1;
    checkPort(svc.port, timing.PORT_PROBE_TIMEOUT).then((alive) => {
      const latest = runners.get(id);
      if (!latest || latest !== run) return;
      if (alive) {
        clearTimeout(run.pollTimer);
        setStatus(id, STATUS.RUNNING, run.pid);
        systemLog(id, `✅ 端口 ${svc.port} 已监听，服务启动成功 (PID: ${run.pid})`);
        return;
      }
      if (run.pollCount >= timing.READY_POLL_MAX) { // 约 2 分钟仍未就绪：进程还活着则视为运行中
        const stillAlive = run.proc.exitCode === null && !run.proc.killed;
        setStatus(id, stillAlive ? STATUS.RUNNING : STATUS.FAILED, run.pid);
        if (stillAlive) systemLog(id, `⚠️ 端口 ${svc.port} 长时间未就绪，进程仍在运行，请检查日志`);
        return;
      }
      run.pollTimer = setTimeout(() => pollUntilReady(id, svc, run), timing.READY_POLL_INTERVAL);
    });
  }

  /** 子进程退出：清理句柄、冲刷日志，并结合端口探活判定最终状态 */
  function handleExit(id, run, code) {
    if (runners.get(id) === run) runners.delete(id);
    clearTimeout(run.pollTimer);
    clearTimeout(run.readyTimer);
    run.splitter.flush();

    const previous = statuses.get(id);
    if (previous && previous.status === STATUS.STOPPING) {
      setStatus(id, STATUS.STOPPED);
      systemLog(id, `■ 服务已停止 (PID: ${run.pid})`);
      return;
    }

    const svc = findService(id);
    if (svc && svc.port) {
      // 启动命令已退出但端口仍在线（如 npx w2 start 拉起的守护进程）→ 服务实际在后台运行
      checkPort(svc.port, timing.PORT_PROBE_TIMEOUT).then((alive) => {
        if (alive) {
          setStatus(id, STATUS.ALREADY);
          systemLog(id, 'ℹ️ 启动命令已退出，但端口仍在线——服务以守护进程方式在后台运行');
        } else {
          setStatus(id, code === 0 ? STATUS.STOPPED : STATUS.FAILED, null);
          systemLog(id, code === 0 ? '■ 进程已退出 (code 0)' : `⚠️ 进程异常退出 (code ${code})`);
        }
      });
      return;
    }
    if (svc && svc.type === TYPE_COMMAND) {
      // 命令任务：无端口概念，按退出码判定完成/失败
      setStatus(id, code === 0 ? STATUS.STOPPED : STATUS.FAILED, null);
      systemLog(id, code === 0 ? `■ 命令执行完成 (code 0, PID: ${run.pid})` : `⚠️ 命令执行失败 (code ${code}, PID: ${run.pid})`);
      return;
    }
    setStatus(id, code === 0 ? STATUS.STOPPED : STATUS.FAILED, null);
    systemLog(id, code === 0 ? '■ 进程已退出 (code 0)' : `⚠️ 进程异常退出 (code ${code})`);
  }

  /**
   * 启动单个服务：先端口探活（已运行则跳过），再拉起进程并轮询端口确认就绪
   * @param {string} id 服务 id
   * @param {{keepLog?: boolean}} [options] keepLog：保留内存中的历史日志（重启时使用，便于看到完整的停止 → 启动过程）
   * @returns {Promise<{ok: boolean, code?: string, status?: string}>} 启动结果
   */
  async function start(id, { keepLog = false } = {}) {
    const svc = findService(id);
    if (!svc) return { ok: false, code: 'not_found' };
    const isCmd = svc.type === TYPE_COMMAND;

    if (runners.has(id) || starting.has(id)) {
      systemLog(id, isCmd ? '该命令正在执行中，请等待完成' : '该服务已由本工具启动，无需重复启动');
      const current = statuses.get(id);
      return { ok: true, code: 'already_started', status: current ? current.status : STATUS.RUNNING };
    }
    clearStopTimers(id); // 之前发起的停止复查不再需要

    starting.add(id);
    try {
      // 1) 启动前检查：端口是否已被占用（说明服务可能已在运行）；命令任务跳过
      setStatus(id, STATUS.CHECKING);
      if (svc.port) {
        systemLog(id, `🔍 启动前检查：探测端口 ${svc.port} ...`);
        const alive = await checkPort(svc.port, timing.PORT_PROBE_TIMEOUT);
        if (alive) {
          setStatus(id, STATUS.ALREADY);
          systemLog(id, `⛔ 端口 ${svc.port} 已被占用，检测到服务已在运行，跳过启动（如需重启请使用「重启」）`);
          return { ok: true, code: 'port_in_use', status: STATUS.ALREADY };
        }
        systemLog(id, `✔ 端口 ${svc.port} 空闲，开始启动...`);
      } else if (isCmd) {
        systemLog(id, '⚡ 命令任务：无端口检测，直接执行...');
      } else {
        systemLog(id, '🔍 该服务未配置端口，跳过启动前检查，直接启动...');
      }

      // 2) 拉起进程；新一轮启动时清空内存日志（页面只显示本轮日志，文件日志继续追加历史）
      if (!keepLog) logStore.reset(id);
      systemLog(id, `▶ ────── ${isCmd ? '执行命令' : '新一轮服务启动'} ──────`);
      setStatus(id, STATUS.STARTING);
      const proc = runHidden(svc.command, svc.cwd);
      const run = { proc, pid: proc.pid, pollTimer: null, readyTimer: null, pollCount: 0, splitter: null };
      run.splitter = new LineSplitter((stream, line) => logStore.append(id, stream, line));
      runners.set(id, run);
      systemLog(id, `▶ 已执行: ${svc.command}  (PID: ${run.pid})`);

      if (proc.stdout) proc.stdout.on('data', (chunk) => run.splitter.write('out', chunk));
      if (proc.stderr) proc.stderr.on('data', (chunk) => run.splitter.write('err', chunk));
      proc.on('error', (err) => {
        if (runners.get(id) !== run) return; // 已被新一轮启动替换
        runners.delete(id);
        clearTimeout(run.pollTimer);
        clearTimeout(run.readyTimer);
        setStatus(id, STATUS.FAILED);
        systemLog(id, `❌ 进程错误: ${err.message}`);
      });
      proc.on('exit', (code) => handleExit(id, run, code));

      // 3) 就绪确认：配了端口 → 轮询端口；未配端口 → 稍后存活即运行中
      if (svc.port) {
        run.pollTimer = setTimeout(() => pollUntilReady(id, svc, run), timing.READY_POLL_DELAY);
      } else {
        run.readyTimer = setTimeout(() => {
          if (runners.get(id) === run && run.proc.exitCode === null) setStatus(id, STATUS.RUNNING, run.pid);
        }, timing.NO_PORT_READY_DELAY);
      }
      return { ok: true, code: 'started', status: STATUS.STARTING };
    } catch (err) {
      setStatus(id, STATUS.FAILED);
      systemLog(id, `❌ 启动失败: ${err.message}`);
      return { ok: false, code: 'spawn_failed', status: STATUS.FAILED };
    } finally {
      starting.delete(id);
    }
  }

  /**
   * 等待服务进入「已有结论」的状态（就绪 / 已在运行 / 已结束 / 失败）
   * @param {string} id 服务 id
   * @param {number} timeout 最长等待时间
   * @returns {Promise<string|null>} 最终状态；超时返回 null
   */
  async function waitUntilSettled(id, timeout) {
    const deadline = Date.now() + timeout;
    for (;;) {
      const current = statuses.get(id);
      if (current && SETTLED_STATES.has(current.status)) return current.status;
      if (Date.now() >= deadline) return null;
      await sleep(timing.BATCH_POLL_INTERVAL);
    }
  }

  /**
   * 等待服务真正停止：进程已退出且（未配端口或）端口已释放
   * @param {string} id 服务 id
   * @param {number} timeout 最长等待时间
   * @returns {Promise<boolean>} 是否已停止
   */
  async function waitUntilStopped(id, timeout) {
    const svc = findService(id);
    const deadline = Date.now() + timeout;
    for (;;) {
      const portReleased = !svc || !svc.port || !(await checkPort(svc.port, timing.PORT_PROBE_TIMEOUT));
      if (!runners.has(id) && portReleased) return true;
      if (Date.now() >= deadline) return false;
      await sleep(timing.RESTART_POLL_INTERVAL);
    }
  }

  /**
   * 重启服务：停止（外部运行的服务同样会先停止）→ 等待端口释放 → 重新启动
   * 服务未在运行时直接启动
   * @param {string} id 服务 id
   * @returns {Promise<{ok: boolean, code?: string, status?: string}>}
   */
  async function restart(id) {
    const svc = findService(id);
    if (!svc) return { ok: false, code: 'not_found' };
    if (svc.type === TYPE_COMMAND) {
      systemLog(id, 'ℹ️ 命令任务是一次性执行，无需重启，可直接再次执行');
      return { ok: false, code: 'is_command' };
    }

    const current = statuses.get(id);
    const running = runners.has(id)
      || (current ? ACTIVE_STATES.has(current.status) : false)
      || (svc.port ? await checkPort(svc.port, timing.PORT_PROBE_TIMEOUT) : false);

    if (running) {
      systemLog(id, '🔁 正在重启：先停止服务...');
      await stop(id);
      if (!(await waitUntilStopped(id, timing.RESTART_STOP_TIMEOUT))) {
        systemLog(id, '❌ 重启中止：服务未能及时停止（端口仍被占用），请检查日志');
        return { ok: false, code: 'stop_failed' };
      }
    } else {
      systemLog(id, '🔁 服务未在运行，直接启动');
    }

    const result = await start(id, { keepLog: true });
    return result;
  }

  /**
   * 按配置的启动顺序与启动延迟批量启动：
   * - 按 order 从小到大分组，组内并行启动，上一组全部就绪（或超时）后再启动下一组
   * - 每个服务启动前先等待各自的 delay 秒
   * @param {string[]} ids 待启动的服务 id（已去重、已校验）
   * @param {(progress: {done: number, total: number, text: string, finished?: boolean}) => void} report 进度回调
   * @returns {Promise<Array<{id: string, ok: boolean, status: string|null}>>}
   */
  async function startBatch(ids, report = () => {}) {
    const services = configStore.get().services;
    const queue = ids
      .map((id, index) => ({ svc: services.find((item) => item.id === id), index }))
      .filter((item) => item.svc)
      .sort((a, b) => a.svc.order - b.svc.order || a.index - b.index); // 顺序相同时保持配置中的先后
    const total = queue.length;
    const results = [];
    let done = 0;
    report({ done, total, text: `开始启动 ${total} 个服务...` });

    let cursor = 0;
    while (cursor < queue.length) {
      const order = queue[cursor].svc.order;
      const group = [];
      while (cursor < queue.length && queue[cursor].svc.order === order) group.push(queue[cursor++].svc);

      // 组内并行：各自等待启动延迟后启动
      const started = await Promise.all(group.map(async (svc) => {
        if (svc.delay > 0) {
          systemLog(svc.id, `⏳ 按配置延迟 ${svc.delay} 秒后启动...`);
          await sleep(svc.delay * 1000);
        }
        const result = await start(svc.id);
        results.push({ id: svc.id, ok: result.ok, status: result.status || null });
        return result.code === 'started' ? svc : null;
      }));
      done += group.length;
      report({ done, total, text: `已启动 ${done}/${total}，等待服务就绪...` });

      // 等待本组服务就绪后再启动下一组，保证有依赖关系的服务按顺序启动
      const waiting = started.filter(Boolean);
      if (waiting.length) {
        const states = await Promise.all(waiting.map((svc) => waitUntilSettled(svc.id, timing.BATCH_READY_TIMEOUT)));
        waiting.forEach((svc, index) => {
          if (!states[index]) systemLog(svc.id, `⚠️ 等待就绪超时（${Math.round(timing.BATCH_READY_TIMEOUT / 1000)} 秒），继续启动后续服务`);
        });
      }
      report({ done, total, text: `已完成 ${done}/${total}` });
    }

    report({ done, total, text: `全部启动流程结束 (${done}/${total})`, finished: true });
    return results;
  }

  /**
   * 按端口查找监听进程并强制结束（停止兜底方案）
   * @param {string} id 服务 id（用于日志）
   * @param {Object} svc 服务配置
   * @returns {Promise<number[]>} 被执行强杀的 PID 列表
   */
  async function killByPort(id, svc) {
    if (!svc.port) return [];
    const pids = await findPidsByPort(svc.port);
    if (!pids.length) {
      systemLog(id, `⚠️ 未找到占用端口 ${svc.port} 的进程`);
      return [];
    }
    systemLog(id, `⚠️ 按端口 ${svc.port} 定位到进程 PID: ${pids.join(', ')}，强制结束...`);
    await Promise.all(pids.map((pid) => killTree(pid)));
    return pids;
  }

  /**
   * 停止后延迟复查：端口已释放 → STOPPED；仍在线 → 按端口强杀兜底后二次复查
   * @param {string} id 服务 id
   * @param {Object} svc 停止时的服务配置
   */
  async function verifyStopped(id, svc) {
    stopTimers.delete(id);
    if (runners.has(id)) return; // 停止后又被重新启动，不能再按旧配置处理
    if (!svc.port) { // 未配端口：无法探活，直接置为已停止
      setStatus(id, STATUS.STOPPED);
      systemLog(id, '■ 停止指令已下发');
      return;
    }
    if (!(await checkPort(svc.port, timing.PORT_PROBE_TIMEOUT))) {
      setStatus(id, STATUS.STOPPED);
      systemLog(id, `■ 端口 ${svc.port} 已释放，服务已停止`);
      return;
    }
    await killByPort(id, svc);
    const recheck = setTimeout(async () => {
      stopTimers.delete(id);
      if (runners.has(id)) return;
      const still = await checkPort(svc.port, timing.PORT_PROBE_TIMEOUT);
      setStatus(id, still ? STATUS.ALREADY : STATUS.STOPPED);
      systemLog(id, still ? `⚠️ 端口 ${svc.port} 仍被占用，请手动检查进程` : `■ 端口 ${svc.port} 已释放，服务已停止`);
    }, timing.KILL_RECHECK_DELAY);
    stopTimers.set(id, recheck);
  }

  /**
   * 停止单个服务（三级策略确保可靠停止）：
   * 1) 本工具启动的进程 → taskkill /PID /T /F 杀进程树
   * 2) 配置了 stopCommand（如 npx w2 stop / nginx.exe -s stop）→ 执行停止命令
   * 3) 兜底：netstat 按端口定位 PID → taskkill 强杀
   * 停止动作后延迟复查端口，未释放则自动兜底强杀
   * @param {string} id 服务 id
   * @returns {Promise<{ok: boolean, code?: string}>}
   */
  async function stop(id) {
    const svc = findService(id);
    if (!svc) return { ok: false, code: 'not_found' };
    if (svc.type === TYPE_COMMAND) {
      systemLog(id, 'ℹ️ 命令任务无需停止'); // 命令任务是一次性执行，无停止概念
      return { ok: false, code: 'is_command' };
    }

    clearStopTimers(id);
    const runner = runners.get(id);
    setStatus(id, STATUS.STOPPING);
    if (runner) {
      systemLog(id, `⏹ 正在终止进程树 (PID: ${runner.pid})...`);
      await killTree(runner.pid);
    } else if (svc.stopCommand) {
      systemLog(id, `⏹ 服务非本工具直接持有进程，执行停止命令: ${svc.stopCommand}`);
      runHidden(svc.stopCommand, svc.cwd);
    } else {
      systemLog(id, '⏹ 服务非本工具直接持有进程，按端口查找并强制结束进程...');
      await killByPort(id, svc);
    }

    const verify = setTimeout(() => verifyStopped(id, svc), timing.STOP_VERIFY_DELAY);
    stopTimers.set(id, verify);
    return { ok: true, code: 'stopping' };
  }

  /**
   * 状态对账：对非本工具持有进程的服务，根据端口探活结果纠正状态并广播。
   * 覆盖两类场景：服务在外部被启动（→ already）、在外部被停止（→ stopped）
   */
  async function reconcile() {
    const services = configStore.get().services;
    const list = await Promise.all(services.map((svc) => getStatus(svc.id)));
    for (const state of list) {
      if (runners.has(state.id) || starting.has(state.id)) continue; // 本工具持有的进程由进程事件驱动
      const current = statuses.get(state.id);
      if (current && current.status === state.status) continue;
      if (state.status === STATUS.ALREADY) {
        systemLog(state.id, `ℹ️ 检测到端口 ${state.port} 已监听，服务正在运行`);
      } else if (state.status === STATUS.STOPPED) {
        systemLog(state.id, `■ 检测到端口 ${state.port} 已离线，服务已停止`);
      }
      setStatus(state.id, state.status, current ? current.pid : null);
    }
  }

  /** 服务配置被删除后清理其残留状态（运行中的进程不受影响） */
  function forget(id) {
    if (!runners.has(id)) statuses.delete(id);
  }

  /** 启动周期性对账任务 */
  function startReconcile() {
    const run = () => reconcile().catch((err) => console.error('[reconcile]', err.message));
    const timer = setInterval(run, timing.RECONCILE_INTERVAL);
    if (timer.unref) timer.unref();
    setTimeout(run, timing.READY_POLL_DELAY);
  }

  return { start, stop, restart, startBatch, getStatus, getStatuses, snapshot, reconcile, startReconcile, forget };
}

module.exports = { createServiceManager };
