import getPort from 'get-port'
import { build, createServer, serve } from 'vitepress'

test('Vapor Content renders the fallback when the route loses its component', async () => {
  const root = '../fixtures/vapor'
  const port = await getPort()
  const production = !!process.env.VITE_TEST_BUILD
  if (production) await build(root)
  const server = production
    ? (await serve({ root, port })).server
    : await createServer(root, { port })
  try {
    if ('ws' in server) await server.listen()
    await page.goto(`http://localhost:${port}/`)
    await page.waitForFunction(
      () => '__vue_app__' in document.querySelector('#app')!
    )
    await page.getByRole('button', { name: 'Clear page' }).click()
    await expect
      .poll(() => page.locator('#app').innerText())
      .toBe('404 Page Not Found')
  } finally {
    await server.close()
  }
})
