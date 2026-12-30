import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { resolveConfig, type SiteConfig } from 'node/config'
import { disposeMdItInstance } from 'node/markdown/markdown'
import { createVitePressPlugin } from 'node/plugin'
import { cacheAllGitTimestamps } from 'node/utils/getGitTimestamp'
import type { Plugin } from 'vite'

vi.mock('node/utils/getGitTimestamp', () => ({
  cacheAllGitTimestamps: vi.fn(async () => {}),
  getGitTimestamp: vi.fn(async () => 0)
}))

const runConfigResolved = async (
  plugins: Awaited<ReturnType<typeof createVitePressPlugin>>
) => {
  const plugin = plugins.find(
    (p): p is Plugin => !!p && 'name' in p && p.name === 'vitepress'
  )!
  const hook = plugin.configResolved!
  const handler = typeof hook === 'function' ? hook : hook.handler
  await handler.call({} as any, { publicDir: '' } as any)
}

describe('node/plugin git timestamp caching', () => {
  let root: string
  let config: SiteConfig

  beforeEach(async () => {
    vi.mocked(cacheAllGitTimestamps).mockClear()
    disposeMdItInstance()
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-git-ts-'))
    await mkdir(path.join(root, '.vitepress'))
    await writeFile(path.join(root, 'index.md'), '# Home\n')
    await writeFile(
      path.join(root, '.vitepress/config.mjs'),
      'export default { lastUpdated: true }\n'
    )
  })

  afterEach(async () => {
    disposeMdItInstance()
    await rm(root, { recursive: true, force: true })
  })

  test('scans git once for the client and server bundles', async () => {
    config = await resolveConfig(root, 'build', 'production')

    await runConfigResolved(
      await createVitePressPlugin(config, false, {}, {}, {})
    )
    await runConfigResolved(
      await createVitePressPlugin(config, true, {}, {}, {})
    )

    expect(cacheAllGitTimestamps).toHaveBeenCalledTimes(1)
  })

  test('scans git in the server bundle when there is no client bundle', async () => {
    config = await resolveConfig(root, 'build', 'production')
    config.mpa = true

    await runConfigResolved(
      await createVitePressPlugin(config, true, {}, {}, {})
    )

    expect(cacheAllGitTimestamps).toHaveBeenCalledTimes(1)
  })

  test('scans git for the dev server', async () => {
    config = await resolveConfig(root, 'serve', 'development')

    await runConfigResolved(await createVitePressPlugin(config))

    expect(cacheAllGitTimestamps).toHaveBeenCalledTimes(1)
  })
})
