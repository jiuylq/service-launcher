import { bootstrap } from './app.js';

bootstrap().catch((err) => {
  console.error('[Service Launcher] 页面初始化失败', err);
  const cards = document.getElementById('cards');
  if (cards) {
    const hint = err && err.status === 401 ? '需要访问令牌，请刷新页面重新登录' : '页面加载失败，请刷新重试';
    cards.innerHTML = `<div class="empty-state"><div class="big">⚠️</div><div>${hint}</div></div>`;
  }
});
