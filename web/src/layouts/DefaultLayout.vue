<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { useRoute } from 'vue-router';
import AppHeader from '../components/AppHeader.vue';
import LogTerminal from '../components/LogTerminal.vue';
import ServiceDrawer from '../components/ServiceDrawer.vue';
import ServiceModal from '../components/ServiceModal.vue';
import { navigation } from '../router';
import { useUiStore } from '../stores/ui';

const route = useRoute();
const ui = useUiStore();
</script>

<template>
  <div class="app">
    <AppHeader />

    <nav class="nav">
      <RouterLink
        v-for="item in navigation"
        :key="item.name"
        :to="item.path"
        class="nav-item"
        :class="{ active: route.name === item.name }"
      >
        <span class="nav-icon">{{ item.icon }}</span>{{ item.title }}
      </RouterLink>
    </nav>

    <main class="page">
      <RouterView />
    </main>

    <LogTerminal />
  </div>

  <ServiceDrawer v-model:open="ui.drawerOpen" />
  <ServiceModal v-model:open="ui.modalOpen" :service="ui.editing" />
</template>
