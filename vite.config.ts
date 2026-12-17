import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem,pt}',
        '**/.git/**',
        '**/logs/**',
        '**/.baseline/**',
        '**/.tools/**',
        '**/*.local.json',
      ],
    },
  },
  build: { rollupOptions: { input: ['index.html', 'beta.html', 'monitor.html'] }, target: 'es2022' },
  plugins: [
    {
      name: 'shared-arena',
      transformIndexHtml: {
        order: 'pre',
        async handler(html) {
          const lab = html.includes('<!-- arena -->')
          if (!lab && !html.includes('<!-- monitor-style -->') && !html.includes('id="intro"'))
            return html
          const { readFile } = await import('node:fs/promises')
          const template = await readFile('web/boot.html', 'utf8')
          const split = template.indexOf('</style>') + 8
          const boot = template.slice(split)
          if (!html.includes('<!-- monitor-style -->'))
            html = html.replace('<head>', '<head>' + template.slice(0, split))
          if (!lab && !html.includes('<!-- monitor-style -->'))
            return html.replace('<body>', '<body>' + boot)
          const page = await readFile('web/index.html', 'utf8')
          if (html.includes('<!-- monitor-style -->'))
            return html.replace(
              '<!-- monitor-style -->',
              page.slice(page.indexOf('<style>'), page.indexOf('</style>') + 8),
            )
          return html.replace(
            '<!-- arena -->',
            page
              .slice(page.indexOf('<style>'), page.indexOf('<script'))
              .replace('<body>', '<body>' + boot),
          )
        },
      },
    },
  ],
})
