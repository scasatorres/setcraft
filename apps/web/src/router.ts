import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import { useSessionStore } from './stores/session'
import AccessView from './views/AccessView.vue'
import AccountView from './views/AccountView.vue'
import SessionsView from './views/SessionsView.vue'
import StatusView from './views/StatusView.vue'

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  const router = createRouter({
    history,
    routes: [
      { path: '/', component: SessionsView, meta: { signedIn: true } },
      { path: '/cuenta', component: AccountView, meta: { signedIn: true } },
      { path: '/entrar', component: AccessView },
      { path: '/estado', component: StatusView },
      { path: '/:path(.*)*', redirect: '/' },
    ],
  })

  router.beforeEach(async (to) => {
    if (to.path === '/estado') return true
    const session = useSessionStore()
    await session.load()
    if (to.meta.signedIn && session.status !== 'signedIn') return '/entrar'
    if (to.path === '/entrar' && session.status === 'signedIn') return '/'
    return true
  })

  return router
}
