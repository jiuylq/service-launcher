import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router';
import './styles/main.css';
import { initTheme } from './stores/theme';

// 挂载前先应用主题，避免白屏闪烁
initTheme();

createApp(App).use(createPinia()).use(router).mount('#app');
