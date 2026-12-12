import { createApp } from 'vue';
import App from './App.vue';
import './styles/main.css';
import { initTheme } from './composables/useTheme';

// 挂载前先应用主题，避免白屏闪烁
initTheme();

createApp(App).mount('#app');
