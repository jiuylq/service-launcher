<script setup lang="ts">
import { RouterLink } from 'vue-router';
</script>

<template>
  <div class="not-found">
    <div class="nf-code">404</div>
    <p>页面不存在</p>
    <RouterLink class="btn" to="/">返回服务总览</RouterLink>
  </div>
</template>
