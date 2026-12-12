<script setup lang="ts">
import { storeToRefs } from 'pinia';
import ControlBar from '../components/ControlBar.vue';
import TypeTabs from '../components/TypeTabs.vue';
import ServiceGrid from '../components/ServiceGrid.vue';
import { useLauncherStore } from '../stores/launcher';

const { typeFilter } = storeToRefs(useLauncherStore());
</script>

<template>
  <ControlBar />
  <TypeTabs v-model="typeFilter" />
  <ServiceGrid />
</template>
