<script setup lang="ts">
import { useToastStore } from '../stores/toast';
import type { ToastKind } from '../stores/toast';

const toastStore = useToastStore();

const icons: Record<ToastKind, string> = { ok: '✅', warn: '⚠️', err: '❌' };
</script>

<template>
  <div class="toasts">
    <div
      v-for="t in toastStore.items"
      :key="t.id"
      class="toast"
      :class="[t.kind, { 'out-anim': t.leaving }]"
    >
      {{ icons[t.kind] }} <span>{{ t.msg }}</span>
    </div>
  </div>
</template>
