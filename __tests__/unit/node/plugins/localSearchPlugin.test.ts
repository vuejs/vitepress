import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { loadLocalSearchIndex } from 'client/theme-default/support/local-search'
import { resolveConfig } from 'node/config'
import { disposeMdItInstance } from 'node/markdown/markdown'
import { clearCache, createMarkdownToVueRenderFn } from 'node/markdownToVue'
import { localSearchPlugin } from 'node/plugins/localSearchPlugin'
import type { DefaultTheme } from 'vitepress/theme'

describe('node/plugins/localSearchPlugin', () => {
  let root: string | undefined
  let nodeEnv: string | undefined
  let renders: Record<string, number>

  beforeEach(() => {
    nodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    // createMarkdownRenderer is a module-level singleton keyed on nothing —
    // reset it so each test's config actually reaches the renderer
    disposeMdItInstance()
    clearCache()
    renders = {}
  })

  afterEach(async () => {
    if (nodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = nodeEnv
    }

    if (root) {
      await rm(root, { recursive: true, force: true })
      root = undefined
    }
  })

  test('indexes rewritten pages by rewritten locale path', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-local-search-'))
    const configDir = path.join(root, '.vitepress')
    await mkdir(configDir)

    await writeFile(
      path.join(root, 'index.md'),
      '# English home\n\nrootonlytoken\n'
    )
    await writeFile(
      path.join(root, 'zh.md'),
      '# Chinese home\n\nlocaleonlytoken\n'
    )
    await writeFile(
      path.join(configDir, 'config.mjs'),
      [
        'export default {',
        '  rewrites: {',
        "    'index.md': 'guide.md',",
        "    'zh.md': 'zh/guide.md'",
        '  },',
        '  locales: {',
        "    root: { label: 'English', lang: 'en' },",
        "    zh: { label: 'Chinese', lang: 'zh' }",
        '  },',
        '  themeConfig: {',
        "    search: { provider: 'local' }",
        '  }',
        '}'
      ].join('\n')
    )

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const plugin = await localSearchPlugin(siteConfig)

    // vite calls configResolved before any other hook
    await (plugin.configResolved as any)?.call(
      {},
      { publicDir: siteConfig.publicDir }
    )

    const indexModule = (await (plugin.load as any)?.handler.call(
      {},
      '/@localSearchIndex'
    )) as string

    expect(indexModule).toContain(
      '"root": () => import(\'@localSearchIndexroot\')'
    )
    expect(indexModule).toContain('"zh": () => import(\'@localSearchIndexzh\')')

    const rootIndex = loadIndex(
      (await (plugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexroot'
      )) as string
    )
    const zhIndex = loadIndex(
      (await (plugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexzh'
      )) as string
    )

    expect(rootIndex.search('rootonlytoken')).toMatchObject([
      { id: '/guide.html#english-home' }
    ])
    expect(rootIndex.search('localeonlytoken')).toEqual([])

    expect(zhIndex.search('localeonlytoken')).toMatchObject([
      { id: '/zh/guide.html#chinese-home' }
    ])
    expect(zhIndex.search('rootonlytoken')).toEqual([])
  })

  test('applies per-locale markdown options (#5350)', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-local-search-'))
    const configDir = path.join(root, '.vitepress')
    await mkdir(configDir)
    await mkdir(path.join(root, 'zh'))

    const content = '::: tip\ntipcontent\n:::\n'
    await writeFile(path.join(root, 'index.md'), `# Home\n\n${content}`)
    await writeFile(
      path.join(root, 'zh', 'index.md'),
      `# Chinese home\n\n${content}`
    )
    await writeFile(
      path.join(configDir, 'config.mjs'),
      [
        'export default {',
        '  locales: {',
        "    root: { label: 'English', lang: 'en' },",
        '    zh: {',
        "      label: 'Chinese',",
        "      lang: 'zh',",
        "      markdown: { container: { tipLabel: 'zhtiplabel' } }",
        '    }',
        '  },',
        '  themeConfig: {',
        "    search: { provider: 'local' }",
        '  }',
        '}'
      ].join('\n')
    )

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const plugin = await localSearchPlugin(siteConfig)

    // configResolved hooks run concurrently, so the search plugin may be the
    // one that creates the shared markdown renderer — page renders must still
    // pick up per-locale options from it
    await (plugin.configResolved as any)?.call(
      {},
      { publicDir: siteConfig.publicDir }
    )

    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      siteConfig.markdown ?? {},
      siteConfig.site.base,
      false,
      false,
      siteConfig
    )

    const rootFile = path.join(root, 'index.md')
    const zhFile = path.join(root, 'zh', 'index.md')
    const rootPage = await render(await readFile(rootFile, 'utf-8'), rootFile)
    const zhPage = await render(await readFile(zhFile, 'utf-8'), zhFile)
    expect(rootPage.vueSrc).toContain('TIP')
    expect(zhPage.vueSrc).toContain('zhtiplabel')

    // the indexed text must use the localized labels too
    await (plugin.load as any)?.handler.call({}, '/@localSearchIndex')
    const rootIndex = loadIndex(
      (await (plugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexroot'
      )) as string
    )
    const zhIndex = loadIndex(
      (await (plugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexzh'
      )) as string
    )
    expect(zhIndex.search('zhtiplabel')).toHaveLength(1)
    expect(rootIndex.search('zhtiplabel')).toEqual([])
    expect(rootIndex.search('tip')).toHaveLength(1)
  })

  test('segments Chinese and Japanese text by default (#4049)', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-local-search-'))
    const configDir = path.join(root, '.vitepress')
    await mkdir(configDir)

    await writeFile(
      path.join(root, 'index.md'),
      '# 首页\n\n全文搜索引擎很好用，日本語の検索機能を改善する。\n'
    )
    await writeFile(
      path.join(configDir, 'config.mjs'),
      "export default { themeConfig: { search: { provider: 'local' } } }"
    )

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const plugin = await localSearchPlugin(siteConfig)
    await (plugin.configResolved as any)?.call(
      {},
      { publicDir: siteConfig.publicDir }
    )
    await (plugin.load as any)?.handler.call({}, '/@localSearchIndex')
    const index = loadIndex(
      (await (plugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexroot'
      )) as string
    )

    expect(index.search('搜索')).toMatchObject([{ id: '/#首页' }])
    expect(index.search('引擎')).toMatchObject([{ id: '/#首页' }])
    expect(index.search('検索')).toMatchObject([{ id: '/#首页' }])
    expect(index.search('改善')).toMatchObject([{ id: '/#首页' }])
    // multi-word query, segmented the same way on both sides
    expect(index.search('検索機能')).toMatchObject([{ id: '/#首页' }])
    expect(index.search('全文搜索')).toMatchObject([{ id: '/#首页' }])
  })

  test('keeps a user provided tokenize', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-local-search-'))
    const configDir = path.join(root, '.vitepress')
    await mkdir(configDir)

    await writeFile(path.join(root, 'index.md'), '# Home\n\n全文搜索引擎\n')
    await writeFile(
      path.join(configDir, 'config.mjs'),
      [
        'export default {',
        '  themeConfig: {',
        '    search: {',
        "      provider: 'local',",
        '      options: {',
        '        miniSearch: {',
        '          options: { tokenize: (text) => text.split("") }',
        '        }',
        '      }',
        '    }',
        '  }',
        '}'
      ].join('\n')
    )

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const plugin = await localSearchPlugin(siteConfig)
    await (plugin.configResolved as any)?.call(
      {},
      { publicDir: siteConfig.publicDir }
    )
    await (plugin.load as any)?.handler.call({}, '/@localSearchIndex')
    const index = loadIndex(
      (await (plugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexroot'
      )) as string,
      { options: { tokenize: (text) => text.split('') } }
    )

    // single characters are only indexed when the custom tokenizer is used
    expect(index.search('搜')).toMatchObject([{ id: '/#home' }])
  })

  test('warns and skips pages that fail to render', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-local-search-'))
    const configDir = path.join(root, '.vitepress')
    await mkdir(configDir)

    await writeFile(path.join(root, 'index.md'), '# Home\n\nhealthytoken\n')
    await writeFile(
      path.join(root, 'broken.md'),
      '# Broken\n\n<!-- @include: ./missing.md -->\n'
    )
    await writeFile(
      path.join(configDir, 'config.mjs'),
      "export default { themeConfig: { search: { provider: 'local' } } }"
    )

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const warn = vi
      .spyOn(siteConfig.logger, 'warn')
      .mockImplementation(() => {})
    const plugin = await localSearchPlugin(siteConfig)

    await (plugin.configResolved as any)?.call(
      {},
      { publicDir: siteConfig.publicDir }
    )

    // the include throws, but indexing the remaining pages must still resolve —
    // in dev this runs unawaited and a rejection would take the server down
    await (plugin.load as any)?.handler.call({}, '/@localSearchIndex')

    const index = loadIndex(
      (await (plugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexroot'
      )) as string
    )

    expect(index.search('healthytoken')).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to index broken.md for search')
    )
  })

  test('does not index pages for the ssr bundle', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-local-search-'))
    const configDir = path.join(root, '.vitepress')
    await mkdir(configDir)

    await writeFile(path.join(root, 'index.md'), '# Home\n\nhealthytoken\n')
    await writeFile(
      path.join(configDir, 'config.mjs'),
      "export default { themeConfig: { search: { provider: 'local' } } }"
    )

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const ssrPlugin = await localSearchPlugin(siteConfig, true)
    const clientPlugin = await localSearchPlugin(siteConfig)
    for (const plugin of [ssrPlugin, clientPlugin]) {
      await (plugin.configResolved as any)?.call(
        {},
        { publicDir: siteConfig.publicDir }
      )
    }

    expect(
      await (ssrPlugin.load as any)?.handler.call({}, '/@localSearchIndex')
    ).toBe('export default {}')
    expect(
      await (ssrPlugin.load as any)?.handler.call({}, '/@localSearchIndexroot')
    ).toBe('export default "{}"')

    expect(
      await (clientPlugin.load as any)?.handler.call({}, '/@localSearchIndex')
    ).toContain('"root": () => import(\'@localSearchIndexroot\')')
    const index = loadIndex(
      (await (clientPlugin.load as any)?.handler.call(
        {},
        '/@localSearchIndexroot'
      )) as string
    )
    expect(index.search('healthytoken')).toHaveLength(1)
  })

  describe('reusing the page render', () => {
    // counts full markdown renders per page, keyed by the page env
    const countingConfig = [
      'markdown: {',
      '  config(md) {',
      "    md.core.ruler.push('count', (state) => {",
      '      const key = state.env?.relativePath',
      '      if (state.inlineMode || !key) return',
      '      globalThis.__renders[key] = (globalThis.__renders[key] ?? 0) + 1',
      '    })',
      '  }',
      '},'
    ]

    afterEach(() => {
      delete (globalThis as any).__renders
      delete (globalThis as any).__renderCalls
    })

    async function setup(config: string[], pages: Record<string, string>) {
      root = await mkdtemp(path.join(tmpdir(), 'vitepress-local-search-'))
      await mkdir(path.join(root, '.vitepress'))
      for (const [file, content] of Object.entries(pages)) {
        await writeFile(path.join(root, file), content)
      }
      await writeFile(
        path.join(root, '.vitepress', 'config.mjs'),
        `export default {\n${[...countingConfig, ...config].join('\n')}\n}`
      )
      ;(globalThis as any).__renders = renders

      const siteConfig = await resolveConfig(root, 'build', 'production')
      const renderPage = await createMarkdownToVueRenderFn(
        siteConfig.srcDir,
        siteConfig.markdown ?? {},
        siteConfig.site.base,
        false,
        siteConfig.cleanUrls ?? false,
        siteConfig
      )
      const createPlugin = async (reuse: boolean) => {
        const plugin = await localSearchPlugin(
          siteConfig,
          false,
          reuse ? () => renderPage : undefined
        )
        await (plugin.configResolved as any)?.call(
          {},
          { publicDir: siteConfig.publicDir }
        )
        return {
          async buildIndex() {
            await (plugin.load as any)?.handler.call({}, '/@localSearchIndex')
            return (await (plugin.load as any)?.handler.call(
              {},
              '/@localSearchIndexroot'
            )) as string
          }
        }
      }
      const transformPages = () =>
        Promise.all(
          Object.entries(pages).map(([file, content]) =>
            renderPage(content, path.join(root!, file))
          )
        )
      return { createPlugin, renderPage, transformPages }
    }

    const pages = {
      'index.md': [
        '# Home',
        '',
        'hometoken [guide](/guide)',
        '',
        '## See [the guide](./guide.md)',
        '',
        'sectiontoken ![logo](/logo.png)'
      ].join('\n'),
      'guide.md': '# Guide\n\nguidetoken [home](/)\n',
      'hidden.md': '---\nsearch: false\n---\n\n# Hidden\n\nhiddentoken\n'
    }
    const searchConfig = ["themeConfig: { search: { provider: 'local' } },"]

    test('renders each page once for the page and the index', async () => {
      const { createPlugin, transformPages } = await setup(searchConfig, pages)
      const plugin = await createPlugin(true)

      // a build runs the page transforms and the index load side by side
      const [, serialized] = await Promise.all([
        transformPages(),
        plugin.buildIndex()
      ])

      expect(renders).toEqual({ 'index.md': 1, 'guide.md': 1, 'hidden.md': 1 })
      const index = loadIndex(serialized)
      expect(index.search('sectiontoken')).toMatchObject([
        { id: '/#see-the-guide', title: 'See the guide', titles: ['Home'] }
      ])
      expect(index.search('guidetoken')).toMatchObject([
        { id: '/guide.html#guide' }
      ])
      expect(index.search('hiddentoken')).toEqual([])
    })

    test('shares a render that is still in flight', async () => {
      const { renderPage } = await setup(searchConfig, pages)
      const file = path.join(root!, 'guide.md')

      // whichever of the page transform and the index asks first renders
      const [a, b] = await Promise.all([
        renderPage(pages['guide.md'], file),
        renderPage(pages['guide.md'], file)
      ])
      expect(a).toBe(b)
      expect(renders).toEqual({ 'guide.md': 1 })
    })

    test.each([
      ['absolute', "base: '/docs/',"],
      ['relative', "base: './',"]
    ])(
      'builds the same index as a separate render (%s base)',
      async (_, base) => {
        const { createPlugin, transformPages } = await setup(
          [...searchConfig, base],
          pages
        )
        const separate = await (await createPlugin(false)).buildIndex()
        expect(renders).toEqual({
          'index.md': 1,
          'guide.md': 1,
          'hidden.md': 1
        })

        await transformPages()
        const reused = await (await createPlugin(true)).buildIndex()
        // only the page transforms rendered, the index reused them
        expect(renders).toEqual({
          'index.md': 2,
          'guide.md': 2,
          'hidden.md': 2
        })
        expect(reused).toBe(separate)
      }
    )

    test('still calls a custom _render', async () => {
      const { createPlugin, transformPages } = await setup(
        [
          "themeConfig: { search: { provider: 'local', options: {",
          '  async _render(src, env, md) {',
          '    globalThis.__renderCalls = (globalThis.__renderCalls ?? 0) + 1',
          "    return (await md.renderAsync(src, env)) + '<p>customtoken</p>'",
          '  }',
          '} } },'
        ],
        { 'index.md': '# Home\n\nhometoken\n' }
      )
      ;(globalThis as any).__renderCalls = 0
      await transformPages()
      const index = loadIndex(await (await createPlugin(true)).buildIndex())

      expect((globalThis as any).__renderCalls).toBe(1)
      expect(renders).toEqual({ 'index.md': 2 })
      expect(index.search('customtoken')).toHaveLength(1)
    })

    test('decides search: false on the markdown frontmatter', async () => {
      const { createPlugin, transformPages } = await setup(
        [
          ...searchConfig,
          'transformPageData(pageData) {',
          "  if (pageData.relativePath === 'guide.md')",
          '    pageData.frontmatter.search = false',
          "  if (pageData.relativePath === 'hidden.md')",
          '    return { frontmatter: { search: true } }',
          '},'
        ],
        pages
      )
      await transformPages()
      const index = loadIndex(await (await createPlugin(true)).buildIndex())

      // transformPageData never affected the index, it still doesn't
      expect(index.search('guidetoken')).toHaveLength(1)
      expect(index.search('hiddentoken')).toEqual([])
      expect(renders).toEqual({ 'index.md': 1, 'guide.md': 1, 'hidden.md': 1 })
    })
  })
})

function loadIndex(
  serializedModule: string,
  miniSearch?: DefaultTheme.MiniSearchOptions
) {
  const serializedIndex = JSON.parse(
    serializedModule.slice('export default '.length)
  )
  // the same way the search box loads it in the browser
  return loadLocalSearchIndex(serializedIndex, miniSearch)
}
