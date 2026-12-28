import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { disposeMdItInstance } from 'node/markdown/markdown'
import { clearCache } from 'node/markdownToVue'
import { createServer } from 'node/server'
import type { ViteDevServer } from 'vite'
import type { SFCParseResult } from 'vue/compiler-sfc'

describe('node/plugin parse cache', () => {
  let root: string
  let server: ViteDevServer

  beforeEach(async () => {
    clearCache()
    disposeMdItInstance()
    // vite only serves files below the real path of the root
    root = await realpath(
      await mkdtemp(path.join(tmpdir(), 'vitepress-parse-cache-'))
    )
    server = await createServer(root, {
      middlewareMode: true,
      watch: null,
      ws: false
    })
  })

  afterEach(async () => {
    await server.close()
    clearCache()
    disposeMdItInstance()
    await rm(root, { recursive: true, force: true })
  })

  test('keeps only the latest version of an edited page', async () => {
    const { client, ssr } = server.environments

    const edit = async (page: string, src: string) => {
      await writeFile(path.join(root, page), src)
      client.moduleGraph.invalidateAll()
      ssr.moduleGraph.invalidateAll()
      await client.transformRequest(`/${page}`)
    }
    const vue = server.config.plugins.find((p) => p.name === 'vite:vue')!
    const cache: Map<string, SFCParseResult> =
      vue.api.options.compiler.parseCache
    const parsed = (page: string) =>
      [...cache.values()]
        .map(({ descriptor }) => descriptor)
        .filter(({ filename }) => filename === `${server.config.root}/${page}`)

    await edit('other.md', '# Other')
    for (const title of ['First', 'Second', 'Third']) {
      await edit('page.md', `# ${title}`)
    }
    const versions = parsed('page.md')
    expect(versions).toHaveLength(1)
    expect(versions[0].source).toContain('Third')
    expect(parsed('other.md')).toHaveLength(1)

    // the other environment reuses the parse result of the same version
    await ssr.transformRequest('/page.md')
    expect(parsed('page.md')).toHaveLength(1)
    expect(parsed('page.md')[0]).toBe(versions[0])
  })
})
