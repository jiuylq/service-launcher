'use strict';

/**
 * OpenAPI 3.0 规范：与服务实际行为保持一致，供第三方生成客户端或直接查看
 * 由 routes/api.js 的 GET /api/openapi.json 输出（公开访问，不含业务数据）
 */

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });

/** @returns {Object} 统一响应体 */
const json = (schema, description) => ({ description, content: { 'application/json': { schema } } });
const error = (description) => json(ref('Error'), description);

/** 只用 id 的请求体 */
const idBody = {
  required: true,
  content: { 'application/json': { schema: { type: 'object', required: ['id'], properties: { id: { type: 'string', description: '服务 id' } } } } },
};

const SECURITY = [{ bearerAuth: [] }, { apiKeyAuth: [] }];

/**
 * 构建规范
 * @param {{port?: number, configPath?: string, logDir?: string}} [meta] 基础信息
 */
function buildSpec(meta = {}) {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Service Launcher API',
      version: '1.0.0',
      description: [
        '本机服务启动管理器的 HTTP 接口。',
        '认证方式：本机（127.0.0.1 / localhost）访问免凭证；其他来源需要访问令牌（`Authorization: Bearer <令牌>`）、API Key（请求头 `X-API-Key` 或 `Authorization: Bearer <Key>`），浏览器页面登录后使用 HttpOnly Cookie。',
        '令牌有「登录有效期」：到期后浏览器需要重新输入令牌。',
        '接口文档、访问令牌管理、API Key 管理只允许本机访问（`/docs/`、`/api/openapi.json`、`/api/tokens*`、`/api/apikeys*`）。',
        '除 `/api/auth/login` 外，所有接口都按上述规则校验凭证。',
        '错误响应统一为 `{ "error": "...", "code": "..." }`，`local_only` 表示该功能仅限本机。',
      ].join('\n\n'),
    },
    servers: [{ url: '/', description: '当前管理页面（也可填写局域网地址）' }],
    tags: [
      { name: '认证', description: '登录与访问控制' },
      { name: '访问令牌', description: '其他设备登录用的令牌（仅本机可管理）' },
      { name: 'API Key', description: '第三方程序凭证的创建与吊销（仅本机可管理）' },
      { name: '配置', description: '服务配置的读写' },
      { name: '服务控制', description: '启动、停止、重启与批量启动' },
      { name: '日志', description: '日志读取与目录操作' },
      { name: '系统', description: '运行状态与接口元信息' },
    ],
    security: SECURITY,
    paths: {
      '/api/health': {
        get: {
          tags: ['系统'],
          summary: '健康检查',
          description: '仅验证服务是否存活，不返回业务数据；可用于探测登录态是否有效（未登录时返回 401）。',
          responses: { 200: json({ type: 'object', properties: { ok: { type: 'boolean' }, uptime: { type: 'integer', description: '运行秒数' } } }, '正常') },
        },
      },
      '/api/meta': {
        get: {
          tags: ['系统'],
          summary: '基础信息',
          responses: {
            200: json({
              type: 'object',
              properties: {
                configPath: { type: 'string' },
                logDir: { type: 'string' },
                port: { type: 'integer' },
                local: { type: 'boolean', description: '本次请求是否来自本机；页面据此显示令牌 / API Key / 文档入口' },
              },
            }, '配置文件与日志目录'),
          },
        },
      },
      '/api/openapi.json': {
        get: {
          tags: ['系统'],
          summary: '接口文档（仅本机）',
          description: '只允许本机访问；其他来源返回 403 `local_only`。',
          security: [],
          responses: {
            200: json({ type: 'object' }, '本文档本身'),
            403: error('非本机访问'),
          },
        },
      },
      '/api/auth/login': {
        post: {
          tags: ['认证'],
          summary: '登录（令牌或 API Key）',
          description: '成功后下发 HttpOnly Cookie，供浏览器页面使用；密钥本身不会返回。',
          security: [],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    token: { type: 'string', description: '页面访问令牌（config.json 的 auth.token）' },
                    apiKey: { type: 'string', description: 'API Key（两者填任意一个）' },
                  },
                },
              },
            },
          },
          responses: {
            200: json({ type: 'object', properties: { ok: { type: 'boolean' }, maxAge: { type: 'integer', description: '登录态保留秒数' } } }, '登录成功'),
            401: error('凭证不正确'),
            429: error('失败次数过多，稍后再试'),
          },
        },
      },
      '/api/tokens': {
        get: {
          tags: ['访问令牌'],
          summary: '列出访问令牌（仅本机）',
          description: '只返回名称、前缀、状态、登录有效期与创建时间，不含令牌与哈希。',
          responses: {
            200: json({
              type: 'object',
              properties: {
                legacy: { type: 'object', properties: { configured: { type: 'boolean', description: 'config.json 是否还有旧的单令牌' } } },
                ttlOptions: { type: 'array', items: { type: 'integer' }, description: '可选登录有效期（天），0 表示永久' },
                tokens: { type: 'array', items: ref('Token') },
              },
            }, '令牌列表'),
            403: error('非本机访问'),
          },
        },
      },
      '/api/tokens/create': {
        post: {
          tags: ['访问令牌'],
          summary: '创建访问令牌（仅本机）',
          description: '返回完整令牌（只返回这一次）与登录有效期。',
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', maxLength: 40, description: '用途备注' },
                    ttlDays: { type: 'integer', minimum: 0, maximum: 365, description: '登录有效期（天），0 表示永久；到期后需要重新输入令牌' },
                  },
                },
              },
            },
          },
          responses: {
            200: json({
              type: 'object',
              properties: { token: { type: 'string' }, record: ref('Token'), maxAge: { type: 'integer', description: '登录态保留秒数' } },
            }, '创建成功'),
            400: error('有效期不合法'),
            403: error('非本机访问'),
          },
        },
      },
      '/api/tokens/toggle': {
        post: {
          tags: ['访问令牌'],
          summary: '吊销 / 恢复访问令牌（仅本机）',
          description: '吊销后该令牌立即失效，用它登录的浏览器也需要重新登录。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['id'],
                  properties: { id: { type: 'string' }, enabled: { type: 'boolean', description: 'false 为吊销，true 为恢复' } },
                },
              },
            },
          },
          responses: { 200: json({ type: 'object', properties: { ok: { type: 'boolean' }, record: ref('Token') } }, '已更新'), 404: error('令牌不存在') },
        },
      },
      '/api/tokens/delete': {
        post: {
          tags: ['访问令牌'],
          summary: '删除访问令牌记录（仅本机）',
          description: '从 config.json 中移除这条记录，不可恢复。',
          requestBody: idBody,
          responses: { 200: json({ type: 'object', properties: { ok: { type: 'boolean' } } }, '已删除'), 404: error('令牌不存在') },
        },
      },
      '/api/tokens/legacy/clear': {
        post: {
          tags: ['访问令牌'],
          summary: '清除 config.json 中的旧令牌（仅本机）',
          description: '把 `auth.token` 置空；已创建的令牌与 API Key 不受影响。',
          responses: { 200: json({ type: 'object', properties: { ok: { type: 'boolean' } } }, '已清除') },
        },
      },
      '/api/apikeys': {
        get: {
          tags: ['API Key'],
          summary: '列出 API Key（仅本机）',
          description: '只返回名称、前缀、状态与创建时间，不含密钥与哈希。',
          responses: {
            200: json({
              type: 'object',
              properties: { tokenEnabled: { type: 'boolean' }, keys: { type: 'array', items: ref('ApiKey') } },
            }, 'Key 列表'),
          },
        },
      },
      '/api/apikeys/create': {
        post: {
          tags: ['API Key'],
          summary: '创建 API Key（仅本机）',
          description: '返回完整 Key，只返回这一次；吊销任意一把不影响其他 Key。',
          requestBody: {
            content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string', maxLength: 40 } } } } },
          },
          responses: {
            200: json({ type: 'object', properties: { key: { type: 'string' }, record: ref('ApiKey') } }, '创建成功'),
          },
        },
      },
      '/api/apikeys/toggle': {
        post: {
          tags: ['API Key'],
          summary: '吊销 / 恢复 API Key（仅本机）',
          description: '吊销后该 Key 立即失效，用它登录的会话也随之失效。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['id'],
                  properties: { id: { type: 'string' }, enabled: { type: 'boolean', description: 'false 为吊销，true 为恢复' } },
                },
              },
            },
          },
          responses: { 200: json({ type: 'object', properties: { ok: { type: 'boolean' }, record: ref('ApiKey') } }, '已更新'), 404: error('Key 不存在') },
        },
      },
      '/api/config': {
        get: {
          tags: ['配置'],
          summary: '读取服务配置',
          description: '不包含访问令牌、API Key 与 CORS 白名单。',
          responses: { 200: json(ref('Config'), '当前配置') },
        },
      },
      '/api/config/service': {
        post: {
          tags: ['配置'],
          summary: '新增或更新单个服务',
          description: '只改这一个服务，不覆盖其他配置项。rev 与磁盘不一致时返回 409 并附带最新配置。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['service'],
                  properties: { rev: { type: 'integer', description: '当前配置版本号，可省略以跳过冲突检测' }, service: ref('Service') },
                },
              },
            },
          },
          responses: { 200: json(ref('Config'), '保存后的配置'), 400: error('字段不合法'), 409: error('配置已被外部修改') },
        },
      },
      '/api/config/delete': {
        post: {
          tags: ['配置'],
          summary: '删除单个服务',
          requestBody: {
            required: true,
            content: {
              'application/json': { schema: { type: 'object', properties: { rev: { type: 'integer' }, id: { type: 'string' } } } },
            },
          },
          responses: { 200: json(ref('Config'), '删除后的配置'), 409: error('配置已被外部修改') },
        },
      },
      '/api/status': {
        get: {
          tags: ['服务控制'],
          summary: '全部服务实时状态',
          description: '包含端口探活结果，耗时与服务数量、网卡数量有关。',
          responses: { 200: json({ type: 'array', items: ref('Status') }, '状态列表') },
        },
      },
      '/api/start': {
        post: {
          tags: ['服务控制'],
          summary: '启动服务',
          description: '启动前会探测端口，已占用则跳过；返回 code 可能为 started / port_in_use / already_started。',
          requestBody: idBody,
          responses: { 200: json(ref('ActionResult'), '已下发'), 404: error('服务不存在') },
        },
      },
      '/api/stop': {
        post: {
          tags: ['服务控制'],
          summary: '停止服务',
          requestBody: idBody,
          responses: { 200: json(ref('ActionResult'), '已下发'), 400: error('命令任务无需停止'), 404: error('服务不存在') },
        },
      },
      '/api/restart': {
        post: {
          tags: ['服务控制'],
          summary: '重启服务',
          description: '先停止并等待端口释放（最多 15 秒），再启动；服务未运行时等同于启动。',
          requestBody: idBody,
          responses: { 200: json(ref('ActionResult'), '已下发'), 400: error('命令任务无需重启'), 404: error('服务不存在') },
        },
      },
      '/api/start-batch': {
        post: {
          tags: ['服务控制'],
          summary: '批量启动（按 order / delay 编排）',
          description: '校验通过后立即返回，进度通过 SSE 的 progress 事件推送；同一时间只允许一个批量任务。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', items: { type: 'string' } } } },
              },
            },
          },
          responses: { 200: json({ type: 'object', properties: { ok: { type: 'boolean' }, total: { type: 'integer' } } }, '已开始'), 409: error('已有批量任务进行中') },
        },
      },
      '/api/logs': {
        get: {
          tags: ['日志'],
          summary: '读取日志',
          description: '不带 id 返回全部服务的内存日志；日志为最近 2000 行。',
          parameters: [{ name: 'id', in: 'query', required: false, schema: { type: 'string' }, description: '服务 id' }],
          responses: { 200: json({ type: 'object' }, '日志条目（按服务 id 分组，或单服务数组）') },
        },
      },
      '/api/logs/open-folder': {
        post: {
          tags: ['日志'],
          summary: '在资源管理器中打开日志目录',
          description: '在运行管理页面的那台机器上弹出资源管理器窗口；不带 id 时打开全局日志目录。',
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'string' } } } } } },
          responses: { 200: json({ type: 'object', properties: { ok: { type: 'boolean' }, dir: { type: 'string' } } }, '已打开'), 404: error('服务不存在') },
        },
      },
      '/api/events': {
        get: {
          tags: ['日志', '服务控制'],
          summary: '实时事件流（SSE）',
          description: '事件类型：init / status / log / progress / config-saved / apikeys-changed。浏览器 EventSource 无法自定义请求头，需要 Cookie 或自行实现 SSE 客户端。',
          responses: {
            200: {
              description: 'text/event-stream',
              content: { 'text/event-stream': { schema: { type: 'string', description: 'data: {json}\\n\\n' } } },
            },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: '页面访问令牌（auth.token）或 API Key' },
        apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key', description: '在「API Key 管理」中生成的 Key' },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: { error: { type: 'string' }, code: { type: 'string', description: 'unauthorized / forbidden / origin_not_allowed 等' } },
        },
        Service: {
          type: 'object',
          required: ['id', 'name', 'cwd', 'command'],
          properties: {
            id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' },
            type: { type: 'string', enum: ['service', 'command'], description: 'service 常驻运行；command 一次性执行' },
            name: { type: 'string' },
            cwd: { type: 'string', description: '工作目录' },
            command: { type: 'string', description: '启动命令，通过 shell 执行' },
            port: { type: 'integer', nullable: true, description: '监听端口，用于启动前检查与就绪判断' },
            stopCommand: { type: 'string', nullable: true },
            order: { type: 'integer', minimum: 0, maximum: 9999, description: '启动顺序，越小越先' },
            delay: { type: 'integer', minimum: 0, maximum: 3600, description: '启动延迟（秒），仅批量启动时生效' },
            logDir: { type: 'string', nullable: true, description: '单独的日志目录（绝对路径）' },
            logFile: { type: 'string', nullable: true, description: '日志文件名，默认 <id>.log' },
          },
        },
        Config: {
          type: 'object',
          properties: { rev: { type: 'integer' }, services: { type: 'array', items: ref('Service') } },
        },
        Status: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            status: { type: 'string', enum: ['idle', 'checking', 'starting', 'running', 'already', 'stopping', 'stopped', 'failed'] },
            pid: { type: 'integer', nullable: true },
            port: { type: 'integer', nullable: true },
            portLive: { type: 'boolean', description: '端口是否能连上' },
          },
        },
        ActionResult: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            code: { type: 'string', description: 'started / port_in_use / already_started / stopping / stop_failed 等' },
            status: { type: 'string', description: '下发后的状态' },
          },
        },
        ApiKey: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            prefix: { type: 'string', description: 'Key 前缀，仅用于辨认' },
            enabled: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        Token: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            prefix: { type: 'string', description: '令牌前缀，仅用于辨认' },
            enabled: { type: 'boolean' },
            ttlDays: { type: 'integer', description: '登录有效期（天），0 表示永久' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
    'x-service-launcher': {
      port: meta.port || null,
      configPath: meta.configPath || null,
      logDir: meta.logDir || null,
    },
  };
}

module.exports = { buildSpec };
