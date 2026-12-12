import { bootstrap } from './app.js';

bootstrap().catch((err) => {
  console.error('[Service Launcher] 页面初始化失败', err);
  const cards = document.getElementById('cards');
  if (cards) {
    cards.innerHTML = '<div class="empty-state"><div class="big">⚠️</div><div>页面加载失败，请刷新重试</div></div>';
  }
});
