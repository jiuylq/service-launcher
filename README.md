# ⚡ Service Launcher

Windows 服务启动管理器：勾选即启、实时日志、端口探活、一键停止。

**前端**：Vue 3 + Vite + TypeScript（完整保留原版暗/亮主题、卡片、日志终端、抽屉、弹窗与拖拽交互）
**后端**：Node.js + Express（配置管理、进程启停、端口探活、SSE 实时事件流）

## 目录结构

```
service-launcher/
├─ config.json            # 服务配置（与旧版本兼容，rev 为版本号）
├─ logs/                  # 每个服务的日志持久化目录
├─ server/                # Express 后端
│  ├─ package.json
│  └─ src/
│     ├─ index.js         # 应用入口：静态托管 + 启动横幅
│     ├─ routes.js        # REST API 与 SSE 路由
│     ├─ config.js        # config.json 读写 / 变更日志
│     ├─ log-store.js     # 日志环形缓冲 + 落盘 + 广播
│     ├─ process-manager.js # 进程启停、状态机、端口探活
│     ├─ ports.js         # 端口探活 / netstat 查找进程
│     ├─ events.js        # SSE 客户端管理
│     └─ paths.js         # 路径常量
├─ web/                   # Vue 3 前端
│  ├─ package.json
│  ├─ vite.config.ts      # 开发时 /api 代理到 3777
│  └─ src/
│     ├─ App.vue
│     ├─ main.ts
│     ├─ api.ts           # 后端 API 封装
│     ├─ types.ts
│     ├─ styles/main.css  # 原版样式整体保留
│     ├─ composables/     # useLauncher / useTheme / useToasts
│     └─ components/      # Header / ControlBar / TypeTabs / Card / Grid /
│                         # LogTerminal / Drawer / Modal / BaseSelect / ToastHost
├─ start.bat              # 一键安装、构建并启动
└─ package.json           # npm workspaces 与根脚本
```

## 快速开始

```bash
# 安装依赖（根目录一次安装所有 workspace）
npm install

# 开发模式：Express(3777) + Vite(5173) 同时启动，界面访问 5173
npm run dev

# 生产模式：构建前端后由 Express 统一托管
npm run build
npm start
# 打开 http://127.0.0.1:3777
```

Windows 下也可以直接双击 `start.bat`（会自动安装依赖、构建前端并启动）。

## 主要变化

- 前端由单文件原生 HTML/JS 拆分为 Vue 3 SFC + TypeScript，逻辑集中在 `useLauncher` 组合式函数中。
- 后端由单文件原生 HTTP 拆分为 Express 模块，接口路径、响应结构与行为保持兼容。
- SSE 日志事件新增 `ts` 时间戳，前端日志时间显示更准确。
- 多标签页场景下通过 `config-saved` 事件自动同步最新配置；保存仍保留 `rev` 冲突检测。
- 端口、配置文件、日志目录均与旧版本一致，升级后无需迁移数据。
