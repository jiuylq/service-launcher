<script setup lang="ts">
import { computed } from 'vue';
import ServiceCard from './ServiceCard.vue';
import { useLauncher } from '../composables/useLauncher';

const emit = defineEmits<{ (e: 'edit', id: string): void }>();

const { services, typeFilter } = useLauncher();

const filtered = computed(() =>
  services.value.filter((s) => typeFilter.value === 'all' || (s.type || 'service') === typeFilter.value),
);

const emptyText = computed(() =>
  typeFilter.value === 'all' ? '暂无配置，点击右上角「新增服务」添加' : '该类型下暂无配置',
);
</script>

<template>
  <div class="cards">
    <ServiceCard
      v-for="svc in filtered"
      :key="svc.id"
      :service="svc"
      @edit="emit('edit', $event)"
    />
    <div v-if="!filtered.length" class="empty-state">
      <div class="big">📭</div>
      {{ emptyText }}
    </div>
  </div>
</template>
