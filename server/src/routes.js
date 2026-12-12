/**
 * REST API 与 SSE 路由
 */
const express = require('express');
const pkg = require('../../package.json');
const { CONFIG_PATH, LOG_DIR } = require('./paths');
const { loadConfig, saveConfig, cfgVal, logConfigChange, normalizeLogging } = require('./config');
const { pushLog, getLogs, cleanOldLogs } = require('./log-store');
const { broadcast, addClient, removeClient } = require('./events');
const { startService, stopService, getStatus, getStatusSnapshot } = require('./process-manager');

const router = express.Router();

/** 异步路由包装：把 rejected promise 交给 Express 错误处理 */
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---- SSE 实时事件流 ----
router.get('/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write('retry: 2000\n\n');
  addClient(res);
  // 连接建立即推送当前全量状态
  res.write(`data: ${JSON.stringify({ type: 'init', statuses: getStatusSnapshot() })}\n\n`);
  req.on('close', () => removeClient(res));
});

// ---- 配置与元信息 ----
router.get('/config', (req, res) => {
  res.json(loadConfig());
});

router.get('/meta', (req, res) => {
  res.json({ configPath: CONFIG_PATH, logDir: LOG_DIR });
});

// ---- 设置（日志策略 / 路径信息） ----
/** 统一设置响应体，避免两个接口返回结构不一致 */
function settingsPayload(logging) {
  return {
    logging,
    paths: { configPath: CONFIG_PATH, logDir: LOG_DIR },
    version: pkg.version,
  };
}

router.get('/settings', (req, res) => {
  const cfg = loadConfig();
  res.json(settingsPayload(normalizeLogging(cfg.logging)));
});

// 只更新 logging 字段，不影响服务列表与 rev（避免触发前端配置冲突）
router.post('/settings', (req, res) => {
  const body = req.body || {};
  const cfg = loadConfig();
  const logging = normalizeLogging({
    ...normalizeLogging(cfg.logging),
    ...(body.logging && typeof body.logging === 'object' ? body.logging : {}),
  });
  cfg.logging = logging;
  saveConfig(cfg);
  if (logging.autoClean) cleanOldLogs(); // 开启自动清理后立即按保留天数执行一次
  pushLog(
    'system',
    'system',
    logging.autoClean
      ? `⚙️ 日志策略已更新：自动清理已开启，保留 ${logging.retentionDays} 天`
      : '⚙️ 日志策略已更新：自动清理已关闭（不会自动删除历史日志）',
  );
  broadcast({ type: 'settings-saved' });
  res.json(settingsPayload(logging));
});

router.get('/logs', (req, res) => {
  res.json(getLogs(req.query.id));
});

router.get('/status', wrap(async (req, res) => {
  const cfg = loadConfig();
  const list = await Promise.all(cfg.services.map((s) => getStatus(s.id)));
  res.json(list);
}));

// 保存/更新单个服务（不做整体覆盖，避免冲掉配置文件里的其他改动）
// rev 不匹配时返回 409 + 最新配置，前端自动重新加载，防止旧页面数据覆盖新配置
router.post('/config/service', (req, res) => {
  const body = req.body || {};
  const svc = body.service;
  if (!svc || !svc.id || !svc.name || !svc.cwd || !svc.command) {
    return res.status(400).json({ error: '配置不完整：id/name/cwd/command 必填' });
  }
  const cfg = loadConfig();
  if (body.rev != null && body.rev !== cfg.rev) {
    return res.status(409).json(Object.assign({ error: '配置已被外部修改，请基于最新配置重试' }, cfg));
  }
  const norm = {
    id: svc.id,
    type: svc.type === 'command' ? 'command' : 'service',
    name: svc.name,
    cwd: svc.cwd,
    command: svc.command,
    port: svc.port || null,
    stopCommand: svc.stopCommand || null,
    checked: false,
  };
  const i = cfg.services.findIndex((s) => s.id === svc.id);
  const oldSvc = i >= 0 ? cfg.services[i] : null;
  if (i >= 0) cfg.services[i] = norm; else cfg.services.push(norm);
  cfg.rev = (cfg.rev || 0) + 1;
  saveConfig(cfg);
  logConfigChange(oldSvc, norm); // 日志记录逐字段变更明细
  broadcast({ type: 'config-saved', id: svc.id });
  res.json(cfg);
});

// 删除单个服务
router.post('/config/delete', (req, res) => {
  const body = req.body || {};
  const cfg = loadConfig();
  if (body.rev != null && body.rev !== cfg.rev) {
    return res.status(409).json(Object.assign({ error: '配置已被外部修改，请基于最新配置重试' }, cfg));
  }
  const del = cfg.services.find((s) => s.id === body.id); // 先取出待删服务用于日志记录
  cfg.services = cfg.services.filter((s) => s.id !== body.id);
  cfg.rev = (cfg.rev || 0) + 1;
  saveConfig(cfg);
  if (del) {
    pushLog(del.id, 'system', `🗑️ 服务「${del.name}」已从配置中删除 (命令: ${cfgVal(del.command)}, 目录: ${cfgVal(del.cwd)})`);
  }
  broadcast({ type: 'config-saved', id: body.id });
  res.json(cfg);
});

// ---- 启停 ----
router.post('/start', wrap(async (req, res) => {
  const { id } = req.body || {};
  const r = await startService(id);
  res.status(r.ok ? 200 : 404).json(r);
}));

router.post('/stop', wrap(async (req, res) => {
  const { id } = req.body || {};
  const ok = await stopService(id);
  res.status(ok ? 200 : 404).json({ ok });
}));

// 批量启动：并行启动，逐个完成后推进整体进度
router.post('/start-batch', wrap(async (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids 不能为空' });
  broadcast({ type: 'progress', total: ids.length, done: 0, text: `开始启动 ${ids.length} 个服务...` });
  let done = 0;
  await Promise.all(ids.map(async (id) => {
    await startService(id);
    done += 1;
    broadcast({ type: 'progress', total: ids.length, done, text: `已完成 ${done}/${ids.length}` });
  }));
  broadcast({ type: 'progress', total: ids.length, done, text: `全部启动流程结束 (${done}/${ids.length})`, finished: true });
  res.json({ ok: true });
}));

// ---- API 404 ----
router.use((req, res) => {
  res.status(404).json({ error: 'not found' });
});

module.exports = router;
