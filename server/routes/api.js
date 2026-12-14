'use strict';

const express = require('express');
const { ApiError } = require('../utils/errors');
const { normalizeService, assertRevision, getPublic } = require('../core/config-store');
const { describeChange, describeDelete } = require('../core/config-diff');
const { openFolder } = require('../utils/windows');
const { generateKey, createRecord, publicView } = require('../core/api-keys');
const { generateToken, createRecord: createTokenRecord, publicView: tokenView, cookieMaxAge } = require('../core/tokens');
const { LIMITS, AUTH } = require('../config/constants');
const { buildSpec } = require('../docs/openapi');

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

  // 接口文档属于本机运维信息：只允许本机查看，避免局域网上的使用者拿到接口清单
  router.get('/openapi.json', auth.localOnly, (req, res) => {
    res.json(buildSpec(meta));
  });

  // 登录接口必须在访问控制之前注册；未启用访问令牌时直接放行
  router.post('/auth/login', asyncRoute(async (req, res) => {
    const body = req.body || {};
    // token 与 apiKey 二选一：页面令牌用于浏览器登录，API Key 让第三方程序也能拿到登录态
    const credential = typeof body.token === 'string' && body.token.trim()
      ? body.token.trim()
      : (typeof body.apiKey === 'string' ? body.apiKey.trim() : '');
    const result = await auth.login(credential);
    if (!result.ok) {
      if (result.locked) throw new ApiError(429, '尝试次数过多，请稍后再试');
      throw new ApiError(401, '访问令牌或 API Key 不正确');
    }
    if (result.cookie) res.setHeader('Set-Cookie', auth.cookie(result.cookie, result.maxAge)); // 登录态写入 HttpOnly Cookie
    res.json({ ok: true, maxAge: result.maxAge || 0 }); // maxAge 用于前端安排「到期重新登录」的提示
  }));

  router.use(auth.middleware);

  // 令牌与 API Key 管理、接口文档都只对本机开放，防止局域网上的使用者自行增删凭证
  router.use(['/tokens', '/apikeys'], auth.localOnly);

  router.get('/health', (req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  router.get('/meta', (req, res) => {
    res.json({ ...meta, local: auth.isLocalRequest(req) });
  });

  /* ---------- 访问令牌管理：页面登录用，支持多把与登录有效期 ---------- */

  router.get('/tokens', (req, res) => {
    const { auth: authCfg } = configStore.get();
    res.json({
      legacy: { configured: authCfg.token !== '' },
      ttlOptions: AUTH.TTL_OPTIONS,
      tokens: tokenView(authCfg.tokens),
    });
  });

  // 新建：返回完整令牌，且只返回这一次；配置里只保留哈希
  router.post('/tokens/create', asyncRoute(async (req, res) => {
    const body = req.body || {};
    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const name = (rawName || '未命名').slice(0, LIMITS.TOKEN_NAME_MAX);
    const ttlDays = body.ttlDays === undefined || body.ttlDays === null ? 0 : Number(body.ttlDays);
    if (!Number.isInteger(ttlDays) || ttlDays < 0 || ttlDays > AUTH.TTL_MAX_DAYS) {
      throw ApiError.badRequest(`登录有效期只能是 0–${AUTH.TTL_MAX_DAYS} 之间的整数天（0 表示永久）`);
    }
    const token = generateToken();
    const record = createTokenRecord(token, name, ttlDays);
    configStore.update((draft) => {
      draft.auth.tokens = [...draft.auth.tokens, record];
    });
    bus.broadcast({ type: 'auth-changed' });
    res.json({
      token,
      record: tokenView([record])[0],
      maxAge: cookieMaxAge(record),
    });
  }));

  // 吊销 / 恢复：吊销后该令牌立即失效，用它登录的浏览器也需要重新登录
  router.post('/tokens/toggle', asyncRoute(async (req, res) => {
    const { id, enabled } = req.body || {};
    if (typeof id !== 'string' || !id) throw ApiError.badRequest('id 不能为空');
    const target = configStore.get().auth.tokens.find((token) => token.id === id);
    if (!target) throw ApiError.notFound('访问令牌不存在');
    configStore.update((draft) => {
      const token = draft.auth.tokens.find((item) => item.id === id);
      if (token) token.enabled = enabled !== false;
    });
    bus.broadcast({ type: 'auth-changed' });
    res.json({ ok: true, record: tokenView([{ ...target, enabled: enabled !== false }])[0] });
  }));

  // 删除：清理不再使用的令牌记录（吊销后才建议删除，页面里会提示）
  router.post('/tokens/delete', asyncRoute(async (req, res) => {
    const { id } = req.body || {};
    if (typeof id !== 'string' || !id) throw ApiError.badRequest('id 不能为空');
    const exists = configStore.get().auth.tokens.some((token) => token.id === id);
    if (!exists) throw ApiError.notFound('访问令牌不存在');
    configStore.update((draft) => {
      draft.auth.tokens = draft.auth.tokens.filter((token) => token.id !== id);
    });
    bus.broadcast({ type: 'auth-changed' });
    res.json({ ok: true });
  }));

  // 清除 config.json 旧配置里的单令牌（令牌改为在页面管理后可以清掉，保留 Key 不受影响）
  router.post('/tokens/legacy/clear', asyncRoute(async (req, res) => {
    configStore.update((draft) => {
      draft.auth.token = '';
    });
    bus.broadcast({ type: 'auth-changed' });
    res.json({ ok: true });
  }));

  /* ---------- API Key 管理（给第三方程序调用接口用，与页面登录互相独立） ---------- */

  router.get('/apikeys', (req, res) => {
    const { apiKeys, auth: authCfg } = configStore.get();
    res.json({
      tokenEnabled: authCfg.token !== '' || authCfg.tokens.length > 0,
      keys: publicView(apiKeys.keys),
    });
  });

  // 新建：返回完整 Key，且只返回这一次；配置里只保留哈希
  router.post('/apikeys/create', asyncRoute(async (req, res) => {
    const rawName = req.body && typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const name = (rawName || '未命名').slice(0, LIMITS.API_KEY_NAME_MAX);
    const key = generateKey();
    const record = createRecord(key, name);
    configStore.update((draft) => {
      draft.apiKeys = { ...draft.apiKeys, keys: [...draft.apiKeys.keys, record] };
    });
    bus.broadcast({ type: 'apikeys-changed' });
    res.json({ key, record: publicView([record])[0] });
  }));

  // 吊销 / 恢复：吊销后该 Key 立即失效（已登录的浏览器也会随之失效）
  router.post('/apikeys/toggle', asyncRoute(async (req, res) => {
    const { id, enabled } = req.body || {};
    if (typeof id !== 'string' || !id) throw ApiError.badRequest('id 不能为空');
    const target = configStore.get().apiKeys.keys.find((key) => key.id === id);
    if (!target) throw ApiError.notFound('API Key 不存在');
    configStore.update((draft) => {
      const key = draft.apiKeys.keys.find((item) => item.id === id);
      if (key) key.enabled = enabled !== false;
    });
    bus.broadcast({ type: 'apikeys-changed' });
    res.json({ ok: true, record: publicView([{ ...target, enabled: enabled !== false }])[0] });
  }));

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
