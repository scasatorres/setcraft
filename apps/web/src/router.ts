import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import { keepInvitation } from './invitation'
import { useSessionStore } from './stores/session'
import AccessView from './views/AccessView.vue'
import AccountView from './views/AccountView.vue'
import InvitationsView from './views/InvitationsView.vue'
import LegalView from './views/LegalView.vue'
import CreateView from './views/CreateView.vue'
import SessionsView from './views/SessionsView.vue'
import SetView from './views/SetView.vue'
import StatusView from './views/StatusView.vue'

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  const router = createRouter({
    history,
    // A legal page opens from its top: one links to the other at its end.
    scrollBehavior: (to, _from, saved) => (to.meta.public ? (saved ?? { top: 0 }) : undefined),
    routes: [
      // `wide`: uses the whole width. `fit` and `still`: on a desktop it takes the height of the window; `fit` also fills a phone. `nav`: the section marked in the navigation.
      { path: '/', component: SessionsView, meta: { signedIn: true, title: 'sessions.title', wide: true, nav: 'sessions' } },
      { path: '/crear', component: CreateView, meta: { signedIn: true, title: 'create.title', wide: true, fit: true, nav: 'sessions' } },
      { path: '/sesiones/:id/:page(analisis)?', component: SetView, meta: { signedIn: true, title: 'set.tab', wide: true, still: true, nav: 'sessions' } },
      { path: '/cuenta', component: AccountView, meta: { signedIn: true, title: 'account.title', nav: 'account' } },
      {
        path: '/invitaciones',
        component: InvitationsView,
        meta: { signedIn: true, ownerOnly: true, title: 'invitations.title', nav: 'invitations' },
      },
      // Never shown: the guard keeps the code and moves on.
      { path: '/invitacion', component: AccessView },
      { path: '/entrar', component: AccessView, meta: { title: 'access.tab', bare: true } },
      { path: '/estado', component: StatusView, meta: { title: 'status.title', public: true } },
      { path: '/privacidad', component: LegalView, props: { doc: 'privacy' }, meta: { title: 'legal.privacy.title', public: true } },
      { path: '/condiciones', component: LegalView, props: { doc: 'terms' }, meta: { title: 'legal.terms.title', public: true } },
      { path: '/:path(.*)*', redirect: '/' },
    ],
  })

  router.beforeEach(async (to, from) => {
    // Read by anyone: the session is not even asked for.
    if (to.meta.public) return true
    // The code leaves the address at once; the access screen takes it from there.
    if (to.path === '/invitacion') {
      const query = keepInvitation(to.hash.slice(1)) ? {} : { estado: 'invalido' }
      return { path: '/entrar', query, replace: true }
    }
    const session = useSessionStore()
    // A step inside a set, as opening a song on a phone, does not wait for the server: the focus and
    // the keys that follow would be lost meanwhile. The session is renewed all the same, and the access
    // screen follows if it turns out to be over.
    const within = to.matched[0] === from.matched[0] && to.params.id !== undefined && to.params.id === from.params.id
    if (within && session.status === 'signedIn') {
      void session.load().then(() => {
        const over = session.status === 'expired' || session.status === 'signedOut'
        if (over && router.currentRoute.value.meta.signedIn) void router.push('/entrar')
      })
      return true
    }
    await session.load()
    if (to.meta.signedIn && session.status !== 'signedIn') return '/entrar'
    if (to.meta.ownerOnly && session.role !== 'owner') return '/'
    if (to.path === '/entrar' && session.status === 'signedIn') return '/'
    return true
  })

  return router
}
