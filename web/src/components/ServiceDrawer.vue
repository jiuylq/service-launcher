<script setup lang="ts">
import { reactive } from 'vue';
import BaseSelect from './BaseSelect.vue';
import { useLauncher } from '../composables/useLauncher';
import { toast } from '../composables/useToasts';
import type { ServiceConfig } from '../types';

const open = defineModel<boolean>('open', { default: false });

const { reloadConfig, saveService } = useLauncher();

const typeOptions = [
  { value: 'service', label: '🛠️ 服务（常驻运行，支持端口检测/停止）' },
  { value: 'command', label: '⚡ 执行命令（一次性运行，输出日志）' },
];

const form = reactive({
  type: 'service',
  name: '',
  cwd: '',
  command: '',
  port: '',
  stopCommand: '',
});

function reset() {
  form.type = 'service';
  form.name = '';
  form.cwd = '';
  form.command = '';
  form.port = '';
  form.stopCommand = '';
}

function close() {
  open.value = false;
}

async function addService() {
  const type = form.type === 'command' ? 'command' : 'service';
  const name = form.name.trim();
  const cwd = form.cwd.trim();
  const command = form.command.trim();
  const port = parseInt(form.port, 10);
  const stopCommand = form.stopCommand.trim();
  if (!name || !cwd || !command) {
    toast('名称、目录、命令为必填项', 'err');
    return;
  }
  // 先同步最新配置，避免冲掉外部修改
  try {
    await reloadConfig();
  } catch (e) {
    // 用当前内存版本
  }
  const svc: ServiceConfig = {
    id: 'svc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    type,
    name,
    cwd,
    command,
    port: type === 'command' ? null : port || null,
    stopCommand: type === 'command' ? null : stopCommand || null,
    checked: false,
  };
  if (await saveService(svc)) {
    reset();
    toast(`「${name}」已添加并保存到 config.json`, 'ok');
  }
}
</script>

<template>
  <div class="drawer-mask" :class="{ open }" @click="close"></div>
  <div class="drawer" :class="{ open }">
    <div class="drawer-head">
      <h2>➕ 新增服务配置</h2>
      <div style="margin-left: auto">
        <button class="icon-btn" title="关闭" @click="close">✕</button>
      </div>
    </div>
    <div class="drawer-body">
      <div class="form-group">
        <label>配置类型</label>
        <BaseSelect v-model="form.type" :options="typeOptions" />
      </div>
      <div class="form-group">
        <label>名称 *</label>
        <input v-model="form.name" placeholder="如: json-server" />
      </div>
      <div class="form-group">
        <label>工作目录 *</label>
        <input v-model="form.cwd" placeholder="D:\Project\xxx" />
      </div>
      <div class="form-group">
        <label>启动命令 *</label>
        <input v-model="form.command" placeholder="如: node index.js / pnpm run dev" />
      </div>
      <div v-show="form.type !== 'command'" class="form-group">
        <label>监听端口（选填，用于启动前检查与就绪判断）</label>
        <input v-model="form.port" placeholder="如: 5666" type="number" />
      </div>
      <div v-show="form.type !== 'command'" class="form-group">
        <label>停止命令（选填，如 npx -y whistle stop / nginx.exe -s stop）</label>
        <input v-model="form.stopCommand" placeholder="留空则默认: taskkill 强杀进程树 + 按端口定位兜底" />
      </div>
      <button class="btn btn-primary" style="width: 100%" @click="addService">＋ 添加并保存</button>
    </div>
    <div class="drawer-foot">
      <button class="btn" @click="close">关闭</button>
    </div>
  </div>
</template>
