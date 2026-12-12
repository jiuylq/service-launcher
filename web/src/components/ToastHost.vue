<script setup lang="ts">
import { toasts } from '../composables/useToasts';
import type { ToastKind } from '../composables/useToasts';

const icons: Record<ToastKind, string> = { ok: '✅', warn: '⚠️', err: '❌' };
</script>

<template>
  <div class="toasts">
    <div
      v-for="t in toasts"
      :key="t.id"
      class="toast"
      :class="[t.kind, { 'out-anim': t.leaving }]"
    >
      {{ icons[t.kind] }} <span>{{ t.msg }}</span>
    </div>
  </div>
</template>
