<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useLauncher } from '../composables/useLauncher';
import { toast } from '../composables/useToasts';

const { services, activeTab, displayLogs, meta, currentLogText, clearLogs } = useLauncher();

const terminalEl = ref<HTMLElement | null>(null);
const bodyEl = ref<HTMLElement | null>(null);
const tabsEl = ref<HTMLElement | null>(null);
const height = ref<number | null>(null);
const dragging = ref(false);
const stick = ref(true);
const clearedMsg = ref('');

const MIN_H = 140; // 最小高度
const BOTTOM_KEEP = 220; // 拖大时距窗口底部至少保留的空间

const emptyText = computed(() => {
  if (clearedMsg.value) return clearedMsg.value;
  return activeTab.value === 'all' ? '等待服务启动后输出日志...' : '该服务暂无日志';
});

const logDirText = computed(() => (meta.logDir ? `📁 日志: ${meta.logDir}` : ''));
const logDirTitle = computed(() => `日志目录: ${meta.logDir}\n配置文件: ${meta.configPath}`);

/** 用户是否停留在底部（手动上翻时暂停自动滚动） */
function onScroll() {
  const el = bodyEl.value;
  if (!el) return;
  stick.value = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
}

/** 新日志到达时自动滚到底部 */
watch(
  () => displayLogs.value.length,
  async () => {
    if (displayLogs.value.length) clearedMsg.value = '';
    await nextTick();
    const el = bodyEl.value;
    if (el && stick.value) el.scrollTop = el.scrollHeight;
  },
);

/** 切换 tab 时清空提示并滚到底部 */
watch(activeTab, async () => {
  clearedMsg.value = '';
  stick.value = true;
  await nextTick();
  const el = bodyEl.value;
  if (el) el.scrollTop = el.scrollHeight;
});

/** tab 栏滚轮横向滚动 */
function onWheel(e: WheelEvent) {
  const el = tabsEl.value;
  if (!el || el.scrollWidth <= el.clientWidth) return;
  e.preventDefault();
  el.scrollLeft += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
}

/** 拖拽顶部边缘条调节终端高度，松手后记忆到 localStorage */
function startDrag(e: MouseEvent) {
  e.preventDefault();
  const startY = e.clientY;
  const startH = terminalEl.value?.getBoundingClientRect().height ?? 300;
  dragging.value = true;
  document.body.classList.add('term-resizing');

  const onMove = (ev: MouseEvent) => {
    const max = window.innerHeight - BOTTOM_KEEP;
    height.value = Math.min(max, Math.max(MIN_H, startH + (startY - ev.clientY)));
  };
  const onUp = () => {
    dragging.value = false;
    document.body.classList.remove('term-resizing');
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    const h = terminalEl.value?.getBoundingClientRect().height;
    if (h) localStorage.setItem('term-height', String(Math.round(h)));
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function copyLog() {
  navigator.clipboard
    .writeText(currentLogText())
    .then(() => toast('日志已复制到剪贴板', 'ok'))
    .catch(() => toast('复制失败', 'err'));
}

function clearLog() {
  clearLogs();
  clearedMsg.value = '日志已清空';
}

onMounted(() => {
  const saved = parseInt(localStorage.getItem('term-height') || '', 10);
  if (saved >= MIN_H) height.value = saved;
});
</script>

<template>
  <div ref="terminalEl" class="terminal" :style="height ? { height: height + 'px' } : undefined">
    <div
      class="term-resize"
      :class="{ dragging }"
      title="拖拽调节日志面板高度"
      @mousedown="startDrag"
    ></div>
    <div class="term-head">
      <div class="term-title"><span class="dots"><i></i><i></i><i></i></span> 实时日志</div>
      <div class="term-tabs-static">
        <div class="term-tab" :class="{ active: activeTab === 'all' }" @click="activeTab = 'all'">
          📊 全部
        </div>
      </div>
      <div ref="tabsEl" id="term-tabs" class="term-tabs" @wheel="onWheel">
        <div
          v-for="svc in services"
          :key="svc.id"
          class="term-tab"
          :class="{ active: activeTab === svc.id }"
          @click="activeTab = svc.id"
        >
          {{ svc.name }}
        </div>
      </div>
      <span
        id="log-dir"
        style="font-size: 11px; color: var(--text-faint); margin-right: 6px; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap"
        :title="logDirTitle"
      >
        {{ logDirText }}
      </span>
      <button class="btn btn-sm" title="复制当前日志" @click="copyLog">📋 复制</button>
      <button class="btn btn-sm" @click="clearLog">🗑 清空</button>
    </div>
    <div ref="bodyEl" class="term-body" @scroll="onScroll">
      <template v-if="displayLogs.length">
        <div v-for="(e, i) in displayLogs" :key="i" class="log-line" :class="e.stream">
          <span class="lv">{{ e.time }}</span>{{ e.line }}
        </div>
      </template>
      <div v-else class="term-empty">{{ emptyText }}</div>
    </div>
  </div>
</template>
