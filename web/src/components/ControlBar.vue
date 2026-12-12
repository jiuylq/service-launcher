<script setup lang="ts">
import { useLauncherStore } from '../stores/launcher';

const launcher = useLauncherStore();
</script>

<template>
  <div class="control-bar">
    <button class="btn btn-primary" @click="launcher.startSelected()">▶ 启动选中服务</button>
    <button class="btn btn-danger" @click="launcher.stopAll()">⏹ 停止全部</button>
    <span class="hint">
      已选 {{ launcher.checkedCount }} 项 / 共 {{ launcher.services.length }} 项
    </span>
    <div class="progress-zone" :class="{ visible: launcher.progress.visible }">
      <div class="progress-label">
        <span>{{ launcher.progress.text }}</span>
        <span>{{ launcher.progress.pct }}%</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" :style="{ width: launcher.progress.pct + '%' }"></div>
      </div>
    </div>
  </div>
</template>
