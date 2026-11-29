import { StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import { StaticRouter } from 'react-router-dom'
import { Analytics } from '@vercel/analytics/react'
import { AppRoutes } from './App.jsx'

/**
 * Renders one route's markup for the prerendered HTML file, at build time only
 * (plugins/vite-plugin-seo.js). The tree mirrors src/main.jsx — the same
 * siblings in the same order — so the browser can hydrate it as is; useId
 * values depend on that shape.
 *
 * Only what React renders on the first pass ends up here: effects (shaders,
 * fade-ins, analytics) run in the browser after hydration.
 */
export function render(url) {
  return renderToString(
    <StrictMode>
      <StaticRouter location={url}>
        <AppRoutes />
      </StaticRouter>
      <Analytics />
    </StrictMode>,
  )
}
