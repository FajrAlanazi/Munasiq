import { copyFileSync } from 'node:fs'
import { join } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Pages can't send headers or rewrite URLs, so the policy goes in a meta tag and 404.html catches deep links
function staticSite(): Plugin {
  const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'"
  return {
    name: 'static-site',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' }],
    writeBundle: ({ dir = 'dist' }) => copyFileSync(join(dir, 'index.html'), join(dir, '404.html')),
  }
}

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), tailwindcss(), ...(process.env.VITE_STATIC ? [staticSite()] : [])],
  // inlined fonts would be data: URLs, and the CSP only allows 'self'
  build: { assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://localhost:8000' } },
})
