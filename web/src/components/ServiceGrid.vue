<script setup lang="ts">
import { computed } from 'vue';
import ServiceCard from './ServiceCard.vue';
import { useLauncherStore } from '../stores/launcher';

const launcher = useLauncherStore();

const filtered = computed(() =>
  launcher.services.filter(
    (s) => launcher.typeFilter === 'all' || (s.type || 'service') === launcher.typeFilter,
  ),
);

const emptyText = computed(() =>
  launcher.typeFilter === 'all' ? '暂无配置，点击右上角「新增服务」添加' : '该类型下暂无配置',
);
</script>

<template>
  <div class="cards">
    <ServiceCard v-for="svc in filtered" :key="svc.id" :service="svc" />
    <div v-if="!filtered.length" class="empty-state">
      <div class="big">📭</div>
      {{ emptyText }}
    </div>
  </div>
</template>
