import { createApp } from "vue"
import App from "./App.vue"
import router from "./router"
import './services/reverb'

// Bootstrap CSS
import "bootstrap/dist/css/bootstrap.min.css"
import "./styles/typography.css"

import axios from "axios"

// Thiết lập baseURL và timeout toàn cục cho axios
const rawApiBase = import.meta.env.VITE_API_BASE_URL || ""
const apiBase = rawApiBase.replace(/\/+$/, "")
if (apiBase) {
  axios.defaults.baseURL = apiBase
}
axios.defaults.timeout = 65000

const app = createApp(App)

app.use(router)

app.mount("#app")
