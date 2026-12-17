import { chromium } from 'playwright'
import { preview } from 'vite'
export async function launch() {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || undefined,
    args: ['--enable-precise-memory-info'],
  })
  const server = await preview({
    build: { outDir: process.env.BETA_DIST || 'dist' },
    preview: { host: '127.0.0.1', port: 0, open: false },
  })
  const url = server.resolvedUrls.local[0]
  const close = async () => {
    await browser.close()
    await server.close()
  }
  return { browser, url, close }
}
