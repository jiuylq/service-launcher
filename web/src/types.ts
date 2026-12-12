/** 配置类型：service=常驻服务 / command=一次性命令任务 */
export type ServiceType = 'service' | 'command';

/** 服务运行状态 */
export type ServiceStatus =
  | 'idle'
  | 'checking'
  | 'starting'
  | 'running'
  | 'already'
  | 'stopping'
  | 'stopped'
  | 'failed';

/** config.json 中的单个服务配置 */
export interface ServiceConfig {
  id: string;
  type?: ServiceType;
  name: string;
  cwd: string;
  command: string;
  port: number | null;
  stopCommand: string | null;
  checked: boolean;
}

/** 后端返回的配置对象 */
export interface LauncherConfig {
  rev: number;
  services: ServiceConfig[];
}

/** 后端返回的实时状态 */
export interface ServiceRuntime {
  id: string;
  status: ServiceStatus;
  pid: number | null;
  port: number | null;
  portLive: boolean;
}

/** 日志来源 */
export type LogStream = 'out' | 'err' | 'system';

/** 一条日志 */
export interface LogEntry {
  id?: string;
  ts?: number;
  stream: LogStream;
  line: string;
}

/** 日志行（供模板直接使用，附带格式化后的时间） */
export interface DisplayLogEntry {
  ts: number;
  time: string;
  stream: LogStream;
  line: string;
}

/** 后端元信息 */
export interface LauncherMeta {
  configPath: string;
  logDir: string;
}

/** 类型筛选值 */
export type TypeFilter = 'all' | ServiceType;

/** 日志保留策略（对应 config.json 的 logging 字段） */
export interface LoggingSettings {
  autoClean: boolean;
  retentionDays: number;
}

/** /api/settings 返回的设置信息 */
export interface LauncherSettings {
  logging: LoggingSettings;
  paths: {
    configPath: string;
    logDir: string;
  };
  version: string;
}
