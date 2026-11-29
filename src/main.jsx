import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/inter'
import '@fontsource-variable/geist-mono'
import './index.css'
import App from './App.jsx'
import { findPage } from './seo/pages'

// Keep this tree in step with src/entry-server.jsx, which prerenders it.
const tree = (
  <StrictMode>
    <App />
    <Analytics />
  </StrictMode>
)

const container = document.getElementById('root')

// The build prerenders each route's markup into its HTML file and marks which
// route it is. Hydrate that markup only when it is what this URL renders: a
// path served another route's file (e.g. /Blocks gets 404.html, while the
// router still renders Blocks) is rendered from scratch instead. `vite dev`
// serves an empty root, which also lands here.
if (container.dataset.route && container.dataset.route === findPage(window.location.pathname).path) {
  hydrateRoot(container, tree)
} else {
  container.textContent = ''
  createRoot(container).render(tree)
}
