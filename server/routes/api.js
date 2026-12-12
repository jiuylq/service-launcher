'use strict';

const express = require('express');
const { ApiError } = require('../utils/errors');
const { normalizeService, assertRevision, getPublic } = require('../core/config-store');
const { describeChange, describeDelete } = require('../core/config-diff');
const { openFolder } = require('../utils/windows');

/** 让 async 路由的异常进入 Express 错误处理链 */
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** 取查询参数中的字符串（重复参数会被解析成数组，此时视为无效） */
function queryString(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * 创建 /api 路由
 * @param {Object} deps
 * @param {import('../core/config-store')} deps.configStore
 * @param {import('../core/log-store').LogStore} deps.logStore
 * @param {import('../core/event-bus').EventBus} deps.bus
 * @param {ReturnType<import('../core/service-manager').createServiceManager>} deps.manager
 * @param {ReturnType<import('../core/auth').createAuth>} deps.auth 访问控制
 * @param {Object} deps.meta 基础信息（配置文件路径、日志目录等）
 */
function createApiRouter({ configStore, logStore, bus, manager, auth, meta }) {
  const router = express.Router();
  const systemLog = (id, line) => logStore.append(id, 'system', line);
  const findService = (id) => configStore.get().services.find((s) => s.id === id) || null;
  let batchRunning = false; // 同一时间只允许一个批量启动任务，避免两次点击互相穿插

  // 登录接口必须在访问控制之前注册；未启用访问令牌时直接放行
  router.post('/auth/login', asyncRoute(async (req, res) => {
    const token = req.body ? req.body.token : null;
    const result = await auth.login(token);
    if (!result.ok) {
      if (result.locked) throw new ApiError(429, '尝试次数过多，请稍后再试');
      throw new ApiError(401, '访问令牌不正确');
    }
    if (result.enabled) res.setHeader('Set-Cookie', auth.cookie(token)); // 登录态写入 HttpOnly Cookie
    res.json({ ok: true });
  }));

  router.use(auth.middleware);

  router.get('/health', (req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  router.get('/meta', (req, res) => {
    res.json(meta);
  });

  router.get('/config', (req, res) => {
    res.json(getPublic()); // 不向页面返回访问令牌
  });

  // 不带 id：返回全部服务的日志（页面初始化一次拉取，避免逐个服务请求）；带 id：返回单个服务
  router.get('/logs', (req, res) => {
    const id = queryString(req.query.id);
    res.json(id ? logStore.get(id) : logStore.getAll());
  });

  // 在资源管理器中打开日志目录：带 id 打开该服务的日志目录，不带 id 打开全局日志目录
  router.post('/logs/open-folder', asyncRoute(async (req, res) => {
    const id = req.body ? req.body.id : null;
    if (id && !findService(id)) throw ApiError.notFound('服务不存在');
    const dir = id ? logStore.dirOf(id) : meta.logDir;
    if (!(await openFolder(dir))) throw new ApiError(500, '打开日志目录失败，请手动打开：' + dir);
    res.json({ ok: true, dir });
  }));

  router.get('/status', asyncRoute(async (req, res) => {
    res.json(await manager.getStatuses());
  }));

  // SSE 实时事件流：日志、状态变更、批量进度都通过这条连接推送
  router.get('/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    bus.add(res);
    // 连接建立即推送当前全量状态（只发给这个新连接）
    res.write(`data: ${JSON.stringify({ type: 'init', statuses: manager.snapshot() })}\n\n`);
    req.on('close', () => bus.remove(res));
  });

  // 保存/更新单个服务（不做整体覆盖，避免冲掉配置文件里的其他改动）
  router.post('/config/service', asyncRoute(async (req, res) => {
    const body = req.body || {};
    const svc = normalizeService(body.service);
    // 两个服务写同一个日志文件会让日志交错在一起，无法区分来源，保存时直接拒绝
    const file = logStore.pathOf(svc);
    const clash = configStore.get().services.find((item) => item.id !== svc.id && logStore.pathOf(item) === file);
    if (clash) throw ApiError.badRequest(`日志文件与「${clash.name}」相同（${file}），请换一个日志目录或文件名`);
    const { result: previous } = configStore.update((draft) => {
      assertRevision(draft, body.rev);
      const index = draft.services.findIndex((s) => s.id === svc.id);
      const old = index >= 0 ? draft.services[index] : null;
      if (index >= 0) draft.services[index] = svc;
      else draft.services.push(svc);
      return old;
    });
    for (const line of describeChange(previous, svc)) systemLog(svc.id, line);
    bus.broadcast({ type: 'config-saved', id: svc.id });
    res.json(getPublic());
  }));

  // 删除单个服务
  router.post('/config/delete', asyncRoute(async (req, res) => {
    const body = req.body || {};
    const { result: removed } = configStore.update((draft) => {
      assertRevision(draft, body.rev);
      const target = draft.services.find((s) => s.id === body.id) || null;
      draft.services = draft.services.filter((s) => s.id !== body.id);
      return target;
    });
    if (removed) systemLog(removed.id, describeDelete(removed));
    manager.forget(body.id);
    bus.broadcast({ type: 'config-saved', id: body.id });
    res.json(getPublic());
  }));

  router.post('/start', asyncRoute(async (req, res) => {
    const { id } = req.body || {};
    const result = await manager.start(id);
    if (result.code === 'not_found') throw ApiError.notFound('服务不存在');
    res.json(result);
  }));

  router.post('/stop', asyncRoute(async (req, res) => {
    const { id } = req.body || {};
    const result = await manager.stop(id);
    if (result.code === 'not_found') throw ApiError.notFound('服务不存在');
    if (result.code === 'is_command') throw ApiError.badRequest('命令任务是一次性执行，无需停止');
    res.json(result);
  }));

  router.post('/restart', asyncRoute(async (req, res) => {
    const { id } = req.body || {};
    const result = await manager.restart(id);
    if (result.code === 'not_found') throw ApiError.notFound('服务不存在');
    if (result.code === 'is_command') throw ApiError.badRequest('命令任务是一次性执行，无需重启');
    res.json(result);
  }));

  // 批量启动：按启动顺序、启动延迟编排。校验通过后立即返回，进度通过 progress 事件推送
  router.post('/start-batch', asyncRoute(async (req, res) => {
    const ids = req.body && Array.isArray(req.body.ids) ? req.body.ids : [];
    if (!ids.length) throw ApiError.badRequest('ids 不能为空');
    const unique = [...new Set(ids.filter((id) => typeof id === 'string'))];
    const known = new Set(configStore.get().services.map((s) => s.id));
    const unknown = unique.filter((id) => !known.has(id));
    if (unknown.length) throw ApiError.badRequest(`未知服务：${unknown.join(', ')}`);
    if (batchRunning) throw new ApiError(409, '已有批量启动任务正在进行，请等待其结束');

    batchRunning = true;
    manager.startBatch(unique, (progress) => {
      const evt = { type: 'progress', total: progress.total, done: progress.done, text: progress.text };
      if (progress.finished) evt.finished = true;
      bus.broadcast(evt);
    })
      .catch((err) => console.error('[batch]', err))
      .finally(() => { batchRunning = false; });
    res.json({ ok: true, total: unique.length });
  }));

  return router;
}

module.exports = { createApiRouter };
