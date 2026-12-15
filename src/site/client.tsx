/// <reference types="vite/client" />
import { createRoot, hydrateRoot } from 'react-dom/client'
import { Site, meta } from './Site'
import '@fontsource-variable/inter'
import './site.css'
const path =
  location.pathname
    .slice(import.meta.env.BASE_URL.length - 1)
    .replace(/\/index\.html$/, '')
    .replace(/\/$/, '') || '/'
function redirectBookmark() {
  if (import.meta.env.MODE === 'pages') return false
  if (
    path !== '/' ||
    !/^#(overview|service-map|traces|logs|incidents|fault-lab|reports|projects)$/.test(location.hash)
  )
    return false
  location.replace('/app' + location.hash)
  return true
}
window.addEventListener('hashchange', redirectBookmark)
if (!redirectBookmark()) {
  const root = document.getElementById('root')!
  const site = <Site path={path} />
  if (root.hasChildNodes()) hydrateRoot(root, site)
  else {
    document.title = meta(path).title
    createRoot(root).render(site)
  }
}
