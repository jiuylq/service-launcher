<script setup lang="ts">
import { reactive, watch } from 'vue';
import { useDialog } from 'naive-ui';
import BaseSelect from './BaseSelect.vue';
import type { ServiceConfig } from '../types';
import { useLauncherStore } from '../stores/launcher';
import { toast } from '../stores/toast';

const props = defineProps<{ service: ServiceConfig | null }>();

const open = defineModel<boolean>('open', { default: false });

const launcher = useLauncherStore();
const dialog = useDialog();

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

function fill(svc: ServiceConfig) {
  form.type = svc.type === 'command' ? 'command' : 'service';
  form.name = svc.name;
  form.cwd = svc.cwd;
  form.command = svc.command;
  form.port = svc.port ? String(svc.port) : '';
  form.stopCommand = svc.stopCommand || '';
}

// 打开弹窗时填充当前服务配置
watch(
  [open, () => props.service],
  () => {
    if (open.value && props.service) fill(props.service);
  },
  { immediate: true },
);

function close() {
  open.value = false;
}

async function save() {
  const svc = props.service;
  if (!svc) return;
  const type = form.type === 'command' ? 'command' : 'service';
  const name = form.name.trim();
  const cwd = form.cwd.trim();
  const command = form.command.trim();
  if (!name || !cwd || !command) {
    toast('名称、目录、命令为必填项', 'err');
    return;
  }
  const updated: ServiceConfig = {
    ...svc,
    type,
    name,
    cwd,
    command,
    port: type === 'command' ? null : parseInt(form.port, 10) || null,
    stopCommand: type === 'command' ? null : form.stopCommand.trim() || null,
    checked: false,
  };
  if (await launcher.saveService(updated)) {
    toast(`「${name}」配置已保存`, 'ok');
    close();
  }
}

/** 实际删除逻辑（由确认弹窗触发） */
async function doRemove(svc: ServiceConfig) {
  // 先同步最新配置，避免删除时 rev 冲突
  try {
    await launcher.reloadConfig();
  } catch (e) {
    // 用当前内存版本
  }
  if (await launcher.deleteService(svc.id)) {
    toast(`「${svc.name}」已删除`, 'warn');
    close();
  }
}

/** 删除前二次确认，避免误点 */
function remove() {
  const svc = props.service;
  if (!svc) return;
  dialog.warning({
    title: '删除服务配置',
    content: `确定要删除「${svc.name}」吗？只会移除 config.json 中的配置，不会停止已在运行的进程。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: () => doRemove(svc),
  });
}
</script>

<template>
  <div class="modal-mask" :class="{ open }" @click.self="close">
    <div class="modal">
      <div class="modal-head">
        <h2>✏️ 编辑配置：{{ service?.name }}</h2>
        <div style="margin-left: auto">
          <button class="icon-btn" title="关闭" @click="close">✕</button>
        </div>
      </div>
      <div class="modal-body">
        <div class="form-group">
          <label>配置类型</label>
          <BaseSelect v-model="form.type" :options="typeOptions" />
        </div>
        <div class="form-group">
          <label>名称 *</label>
          <input v-model="form.name" />
        </div>
        <div class="form-group">
          <label>工作目录 *</label>
          <input v-model="form.cwd" />
        </div>
        <div class="form-group">
          <label>启动命令 *</label>
          <input v-model="form.command" />
        </div>
        <div v-show="form.type !== 'command'" class="form-group">
          <label>监听端口（选填）</label>
          <input v-model="form.port" type="number" />
        </div>
        <div v-show="form.type !== 'command'" class="form-group">
          <label>停止命令（选填，留空走默认停止策略）</label>
          <input v-model="form.stopCommand" placeholder="留空则默认: taskkill 强杀进程树 + 按端口定位兜底" />
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn btn-danger" style="flex: 0 0 auto" @click="remove">🗑 删除服务</button>
        <button class="btn btn-primary" @click="save">💾 保存修改</button>
      </div>
    </div>
  </div>
</template>
