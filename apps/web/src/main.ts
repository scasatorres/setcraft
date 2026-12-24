import { createPinia } from 'pinia'
import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import { createAppI18n } from './i18n'
import StatusView from './views/StatusView.vue'
import './style.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [{ path: '/:path(.*)*', component: StatusView }],
})

createApp(App).use(createPinia()).use(router).use(createAppI18n()).mount('#app')
