<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AppHeader from './components/AppHeader.vue';
import ControlBar from './components/ControlBar.vue';
import TypeTabs from './components/TypeTabs.vue';
import ServiceGrid from './components/ServiceGrid.vue';
import LogTerminal from './components/LogTerminal.vue';
import ServiceDrawer from './components/ServiceDrawer.vue';
import ServiceModal from './components/ServiceModal.vue';
import ToastHost from './components/ToastHost.vue';
import { useLauncher } from './composables/useLauncher';
import { toast } from './composables/useToasts';
import type { ServiceConfig } from './types';

const { services, typeFilter, initLauncher, reloadConfig } = useLauncher();

const drawerOpen = ref(false);
const modalOpen = ref(false);
const editing = ref<ServiceConfig | null>(null);

onMounted(() => {
  initLauncher();
});

/**
 * 打开编辑弹窗：先同步最新配置（防止覆盖外部修改），再填充当前服务配置
 */
async function openEdit(id: string) {
  try {
    await reloadConfig();
  } catch (e) {
    // 加载失败仍用内存数据
  }
  const svc = services.value.find((s) => s.id === id);
  if (!svc) {
    toast('服务不存在（可能已被删除）', 'err');
    return;
  }
  editing.value = { ...svc };
  modalOpen.value = true;
}
</script>

<template>
  <div class="bg-orbs"></div>

  <div class="app">
    <AppHeader @add="drawerOpen = true" />
    <ControlBar />
    <TypeTabs v-model="typeFilter" />
    <ServiceGrid @edit="openEdit" />
    <LogTerminal />
  </div>

  <ServiceDrawer v-model:open="drawerOpen" />
  <ServiceModal v-model:open="modalOpen" :service="editing" />
  <ToastHost />
</template>
