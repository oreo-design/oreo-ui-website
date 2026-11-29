import { mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import {
  pages,
  indexablePages,
  notFoundPage,
  headTagsFor,
  structuredDataFor,
  SITE_URL,
  SITE_NAME,
} from '../src/seo/pages.js'

const START = '<!-- seo:start -->'
const END = '<!-- seo:end -->'
const ROOT = '<div id="root"></div>'

// Google shows about this much of each; longer is cut off in results.
const TITLE_MAX = 60
const DESCRIPTION_MIN = 120
const DESCRIPTION_MAX = 160

function escapeAttr(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function renderHead(page, indent = '    ') {
  const { title, canonical, meta } = headTagsFor(page)
  const lines = [`<title>${escapeAttr(title)}</title>`]

  for (const tag of meta) {
    const key = tag.name ? `name="${tag.name}"` : `property="${tag.property}"`
    lines.push(`<meta ${key} content="${escapeAttr(tag.content)}" />`)
  }
  if (canonical) lines.push(`<link rel="canonical" href="${canonical}" />`)

  // `<` is escaped so no string in the data can close the script early.
  const json = JSON.stringify(structuredDataFor(page)).replace(/</g, '\\u003c')
  lines.push(`<script type="application/ld+json" id="structured-data">${json}</script>`)

  return lines.map((line) => indent + line).join('\n')
}

function htmlForPage(template, page, body) {
  const start = template.indexOf(START)
  const end = template.indexOf(END)
  if (start === -1 || end === -1) {
    throw new Error(`index.html is missing the ${START} … ${END} markers`)
  }
  const indent = ' '.repeat(Math.max(0, start - (template.lastIndexOf('\n', start) + 1)))
  return (
    template.slice(0, start) +
    START +
    '\n' +
    renderHead(page, indent) +
    '\n' +
    indent +
    template.slice(end)
  ).replace(ROOT, () => `<div id="root" data-route="${page.path}">${body}</div>`)
}

function renderSitemap() {
  const urls = indexablePages
    .map((page) => `  <url><loc>${SITE_URL}${page.path === '/' ? '/' : page.path}</loc></url>`)

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- Generated at build time from src/seo/pages.js — do not edit by hand. -->',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n')
}

/**
 * llms.txt (https://llmstxt.org): a plain-text summary of the site for AI
 * assistants and crawlers. Only says what oreoui.com itself says; the page
 * list and descriptions come from src/seo/pages.js.
 */
function renderLlmsTxt() {
  const [home, ...rest] = indexablePages
  const link = (page) =>
    `- [${page.title}](${SITE_URL}${page.path === '/' ? '/' : page.path}): ${page.description}`

  return [
    `# ${SITE_NAME}`,
    '',
    `> ${home.description}`,
    '',
    'Oreo is a UI library for teams building AI agent products. It covers the pieces those ' +
      'products need, such as prompt composers, attachment bars, config menus, thinking states, ' +
      'context assembly, tool bars and task planners, along with blocks, illustrations and icons ' +
      'made for agent interfaces.',
    '',
    'It is built by product designers, design engineers and creatives from design system teams ' +
      'at TikTok, Meta, Tencent and frog. The library is coming soon; oreoui.com takes email ' +
      'sign-ups for early access.',
    '',
    '## Pages',
    '',
    link(home),
    ...rest.map(link),
    '',
  ].join('\n')
}

/**
 * Checks every indexable page's metadata before anything is written: a missing
 * title, description or canonical fails the build; a title or description
 * Google would cut off (or one too short to be useful) only warns.
 */
function checkMeta(warn) {
  const errors = []
  for (const page of indexablePages) {
    const { title, canonical, meta } = headTagsFor(page)
    const description = meta.find((tag) => tag.name === 'description')?.content ?? ''

    if (!title) errors.push(`${page.path}: no title`)
    if (!description) errors.push(`${page.path}: no description`)
    if (!canonical) errors.push(`${page.path}: no canonical URL`)

    if (title && title.length > TITLE_MAX) {
      warn(`${page.path}: title is ${title.length} characters (keep it to ${TITLE_MAX})`)
    }
    if (description && (description.length < DESCRIPTION_MIN || description.length > DESCRIPTION_MAX)) {
      warn(
        `${page.path}: description is ${description.length} characters ` +
          `(aim for ${DESCRIPTION_MIN}–${DESCRIPTION_MAX})`,
      )
    }
  }
  if (errors.length) {
    throw new Error(`page metadata in src/seo/pages.js is incomplete:\n  ${errors.join('\n  ')}`)
  }
}

/**
 * Builds src/entry-server.jsx for Node into a scratch folder and loads it, so
 * each route's markup can be rendered with the very same CSS-module class
 * names as the client bundle. It is a separate, plain build (no config file,
 * so this plugin doesn't run inside it again).
 */
async function loadServerRenderer(root, mode) {
  const outDir = path.join(root, 'node_modules/.cache/oreo-seo-ssr')
  await build({
    configFile: false,
    root,
    mode,
    logLevel: 'warn',
    publicDir: false,
    plugins: [react()],
    build: {
      ssr: 'src/entry-server.jsx',
      outDir,
      emptyOutDir: true,
      rollupOptions: { output: { entryFileNames: 'entry-server.mjs' } },
    },
  })
  const { render } = await import(pathToFileURL(path.join(outDir, 'entry-server.mjs')).href)
  return { render, cleanup: () => rm(outDir, { recursive: true, force: true }) }
}

/** The file each route is served from: / → index.html, /blocks → blocks.html. */
function outputFileFor(pathname) {
  return pathname === '/' ? 'index.html' : `${pathname.replace(/^\//, '')}.html`
}

/**
 * Gives every route its own HTML file with the right <head> (meta tags and
 * JSON-LD) and the page's own markup already in <div id="root">, so crawlers,
 * AI assistants and link unfurlers see real per-page content instead of one
 * empty shell. Generates sitemap.xml and llms.txt from the same route list.
 *
 * The site is still a single-page app: src/main.jsx hydrates the prerendered
 * markup, and anything that needs the browser (shaders, fade-ins, analytics)
 * starts in effects after that. Unknown paths get 404.html, which Vercel
 * serves with a real 404 status (vercel.json has no catch-all rewrite for that
 * reason).
 */
export default function seoPlugin() {
  let outDir = 'dist'
  let root
  let mode = 'production'
  // Set when the client build fails; closeBundle still runs then, and must
  // not prerender from whatever an earlier build left in outDir.
  let failed = false

  return {
    name: 'oreo-seo',

    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
      root = config.root
      mode = config.mode
    },

    buildStart() {
      failed = false
      checkMeta((message) => this.warn(message))
    },

    buildEnd(error) {
      if (error) failed = true
    },

    // Serve the generated sitemap in `vite dev` too, so it can be checked
    // locally instead of only after a deploy.
    configureServer(server) {
      server.middlewares.use('/sitemap.xml', (_req, res) => {
        res.setHeader('Content-Type', 'application/xml')
        res.end(renderSitemap())
      })
      server.middlewares.use('/llms.txt', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(renderLlmsTxt())
      })
    },

    async closeBundle() {
      if (failed) return
      const indexPath = path.join(outDir, 'index.html')
      const template = await readFile(indexPath, 'utf8')
      if (!template.includes(ROOT)) {
        throw new Error(`index.html must contain an empty ${ROOT} for the page markup`)
      }

      const { render, cleanup } = await loadServerRenderer(root, mode)
      const written = []
      try {
        for (const page of [...pages, notFoundPage]) {
          const file = page === notFoundPage ? '404.html' : outputFileFor(page.path)
          const target = path.join(outDir, file)
          await mkdir(path.dirname(target), { recursive: true })
          await writeFile(target, htmlForPage(template, page, render(page.path)))
          written.push(file)
        }
      } finally {
        await cleanup()
      }

      await writeFile(path.join(outDir, 'sitemap.xml'), renderSitemap())
      await writeFile(path.join(outDir, 'llms.txt'), renderLlmsTxt())
      written.push('sitemap.xml', 'llms.txt')

      this.info?.(`prerendered ${written.length} files: ${written.join(', ')}`)
    },
  }
}
