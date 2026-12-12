<script setup lang="ts">
import { useLauncher } from '../composables/useLauncher';

const { checkedCount, services, progress, startSelected, stopAll } = useLauncher();
</script>

<template>
  <div class="control-bar">
    <button class="btn btn-primary" @click="startSelected">▶ 启动选中服务</button>
    <button class="btn btn-danger" @click="stopAll">⏹ 停止全部</button>
    <span class="hint">已选 {{ checkedCount }} 项 / 共 {{ services.length }} 项</span>
    <div class="progress-zone" :class="{ visible: progress.visible }">
      <div class="progress-label">
        <span>{{ progress.text }}</span>
        <span>{{ progress.pct }}%</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" :style="{ width: progress.pct + '%' }"></div>
      </div>
    </div>
  </div>
</template>
