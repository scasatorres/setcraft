// First: the schemas of the contract are built as they are imported.
import '@setcraft/shared/jitless'
import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { followFocusInput } from './focusRing'
import { createAppI18n } from './i18n'
import { createAppRouter } from './router'
import './style.css'

followFocusInput()
// Pinia first: the router guard reads the session store.
createApp(App).use(createPinia()).use(createAppRouter()).use(createAppI18n()).mount('#app')
