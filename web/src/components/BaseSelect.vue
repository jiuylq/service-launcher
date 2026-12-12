<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

interface Option {
  value: string;
  label: string;
}

const props = defineProps<{
  modelValue: string;
  options: Option[];
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
}>();

const root = ref<HTMLElement | null>(null);
const open = ref(false);

const current = computed(() => props.options.find((o) => o.value === props.modelValue));

function toggle() {
  open.value = !open.value;
}

function pick(value: string) {
  emit('update:modelValue', value);
  open.value = false;
}

/** 点击组件外部时关闭 */
function onDocClick() {
  open.value = false;
}

onMounted(() => document.addEventListener('click', onDocClick));
onBeforeUnmount(() => document.removeEventListener('click', onDocClick));
</script>

<template>
  <div ref="root" class="cselect" :class="{ open }">
    <button type="button" class="cselect-btn" @click.stop="toggle">
      <span class="cselect-label">{{ current?.label }}</span>
      <span class="cselect-arrow"></span>
    </button>
    <div class="cselect-list">
      <div
        v-for="opt in options"
        :key="opt.value"
        class="cselect-opt"
        :class="{ selected: opt.value === modelValue }"
        @click.stop="pick(opt.value)"
      >
        {{ opt.label }}
      </div>
    </div>
  </div>
</template>
