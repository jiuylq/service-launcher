<script setup lang="ts">
import type { TypeFilter } from '../types';

const model = defineModel<TypeFilter>({ required: true });

const tabs: Array<{ value: TypeFilter; label: string }> = [
  { value: 'all', label: '📋 全部' },
  { value: 'service', label: '🛠️ 服务' },
  { value: 'command', label: '⚡ 命令' },
];
</script>

<template>
  <div class="type-tabs">
    <div
      v-for="tab in tabs"
      :key="tab.value"
      class="type-tab"
      :class="{ active: model === tab.value }"
      @click="model = tab.value"
    >
      {{ tab.label }}
    </div>
  </div>
</template>
