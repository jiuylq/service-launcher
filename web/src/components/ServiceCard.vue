<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLauncher } from '../composables/useLauncher';
import { toast } from '../composables/useToasts';
import type { ServiceConfig } from '../types';

const props = defineProps<{ service: ServiceConfig }>();

const emit = defineEmits<{
  (e: 'edit', id: string): void;
}>();

const {
  checkedIds,
  activeTab,
  runtimeOf,
  statusLabel,
  isCommand,
  toggleCheck,
  startService,
  stopService,
  refreshOne,
} = useLauncher();

const spinning = ref(false);

const isCmd = computed(() => isCommand(props.service));
const st = computed(() => runtimeOf(props.service.id));
const checked = computed(() => checkedIds.has(props.service.id));
const runningState = computed(() => st.value.status === 'running' || st.value.status === 'already');

function onCardClick() {
  toggleCheck(props.service.id);
}

async function onRefresh() {
  if (spinning.value) return;
  spinning.value = true;
  const result = await refreshOne(props.service.id);
  const label = result ? statusLabel(result, isCmd.value) : '未知状态';
  const online = !isCmd.value && !!result?.portLive;
  const kind = online || (isCmd.value && result?.status === 'stopped') ? 'ok' : 'warn';
  toast(`${props.service.name}：${label}${online ? ' · 端口在线' : ''}`, kind);
  spinning.value = false;
}

function showLog() {
  activeTab.value = props.service.id;
}
</script>

<template>
  <div
    class="card"
    :class="{
      checked,
      'running-state': runningState,
      'failed-state': st.status === 'failed',
    }"
    @click="onCardClick"
  >
    <div class="card-top">
      <div class="checkbox"></div>
      <div class="card-name" :title="service.name">{{ service.name }}</div>
      <button
        class="edit-btn"
        :title="isCmd ? '编辑此命令配置' : '编辑此服务配置'"
        @click.stop="emit('edit', service.id)"
      >
        ✏️
      </button>
      <span class="status-dot" :class="'st-' + st.status"></span>
    </div>
    <div class="card-body">
      <div class="meta-row">
        <span class="k">命令</span>
        <span class="v" :title="service.command">{{ service.command }}</span>
      </div>
      <div class="meta-row">
        <span class="k">目录</span>
        <span class="v" :title="service.cwd">{{ service.cwd }}</span>
      </div>
      <div class="meta-row" style="gap: 8px">
        <span class="status-text" :class="'st-' + st.status">{{ statusLabel(st, isCmd) }}</span>
        <span v-if="st.pid" style="font-family: var(--mono); font-size: 11px; color: var(--text-faint)">
          PID {{ st.pid }}
        </span>
        <span v-if="isCmd" class="type-badge" style="margin-left: auto">⚡ 命令任务</span>
        <span
          v-else-if="service.port"
          class="port-badge"
          :class="{ live: st.portLive }"
          style="margin-left: auto"
        >
          :{{ service.port }}{{ st.portLive ? ' 在线' : '' }}
        </span>
      </div>
    </div>
    <div class="card-foot">
      <template v-if="isCmd">
        <button class="btn btn-sm btn-primary" @click.stop="startService(service.id)">▶ 执行</button>
        <button
          class="btn btn-sm"
          :class="{ spin: spinning }"
          title="刷新执行状态"
          @click.stop="onRefresh"
        >
          🔄
        </button>
        <button class="btn btn-sm" style="margin-left: auto" @click.stop="showLog">📜 日志</button>
      </template>
      <template v-else>
        <button class="btn btn-sm btn-primary" @click.stop="startService(service.id)">▶ 启动</button>
        <button class="btn btn-sm" @click.stop="stopService(service.id)">⏹ 停止</button>
        <button
          class="btn btn-sm"
          :class="{ spin: spinning }"
          title="刷新此服务状态（端口探活）"
          @click.stop="onRefresh"
        >
          🔄
        </button>
        <button class="btn btn-sm" style="margin-left: auto" @click.stop="showLog">📜 日志</button>
      </template>
    </div>
  </div>
</template>
