import { createRouter, createWebHistory } from 'vue-router';
import type { RouteRecordRaw } from 'vue-router';

/** 顶部导航项（与路由表对应，避免在模板里重复写标题） */
export const navigation = [
  { name: 'dashboard', path: '/', title: '服务总览', icon: '🗂' },
  { name: 'settings', path: '/settings', title: '设置', icon: '⚙️' },
] as const;

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'dashboard',
    component: () => import('../views/DashboardView.vue'),
    meta: { title: '服务总览' },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('../views/SettingsView.vue'),
    meta: { title: '设置' },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('../views/NotFoundView.vue'),
    meta: { title: '页面不存在' },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
});

// 路由切换时同步浏览器标题
router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : '';
  document.title = title ? `${title} · ⚡ Service Launcher` : '⚡ Service Launcher · 服务启动管理';
});

export default router;
