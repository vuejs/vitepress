import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { resolveConfig, type SiteConfig } from 'node/config'
import { disposeMdItInstance } from 'node/markdown/markdown'
import { createMarkdownToVueRenderFn } from 'node/markdownToVue'
import { compileScript, parse } from 'vue/compiler-sfc'

describe('node/markdownToVue', () => {
  let root: string | undefined

  afterEach(async () => {
    if (root) {
      await rm(root, { recursive: true, force: true })
      root = undefined
    }
  })

  test('records source line numbers for dead links', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-dead-link-'))

    const file = path.join(root, 'index.md')
    const src = '# Home\n\nIntro\n\n[Missing](./missing.md)\n'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render(src, file)

    expect(result.deadLinks).toContainEqual({
      url: './missing',
      file,
      line: 5
    })
  })

  test('records source line numbers after frontmatter', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-dead-link-'))

    const file = path.join(root, 'index.md')
    const src =
      '---\ntitle: Home\n---\n# Home\n\nIntro\n\n[Missing](./missing.md)\n'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render(src, file)

    expect(result.deadLinks).toContainEqual({
      url: './missing',
      file,
      line: 8
    })
  })

  test('selects included heading sections after frontmatter', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-include-'))

    const file = path.join(root, 'index.md')
    const source = path.join(root, 'source.md')
    await writeFile(
      source,
      [
        '---',
        'description: Source description',
        '---',
        '# Intro',
        '',
        'intro text',
        '',
        '## Shared',
        '',
        'shared before target',
        '',
        '## Target',
        '',
        'target text',
        '',
        '### Child',
        '',
        'child text',
        '',
        '## Shared',
        '',
        'shared after target',
        ''
      ].join('\n')
    )
    const src = '<!--@include: ./source.md#target-->'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render(src, file)

    expect(result.vueSrc).toContain('<p>target text</p>')
    expect(result.vueSrc).toContain('<h3 id="child"')
    expect(result.vueSrc).toContain('<p>child text</p>')
    expect(result.vueSrc).not.toContain('Source description')
    expect(result.vueSrc).not.toContain('intro text')
    expect(result.vueSrc).not.toContain('shared before target')
    expect(result.vueSrc).not.toContain('shared after target')
  })

  test('applies rewrites with mismatched Windows drive letter case', async () => {
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-rewrite-'))

    const file = path.join(root, 'index.md')
    await writeFile(file, '# Home\n')

    const siteConfig = await resolveConfig(root, 'build', 'production')
    siteConfig.srcDir = 'c:/site/docs'
    siteConfig.pages = ['en/index.md']
    siteConfig.rewrites = {
      map: { 'en/index.md': 'index.md' },
      inv: { 'index.md': 'en/index.md' }
    }
    ;(siteConfig as any).__dirty = true

    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render('# Home\n', 'C:/site/docs/en/index.md')

    expect(result.pageData.relativePath).toBe('index.md')
  })

  test('warns when transformPageData rewrites an interpolated value', async () => {
    disposeMdItInstance()
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-eager-'))

    const file = path.join(root, 'index.md')
    const src = '---\ntitle: Old\n---\n\n# {{ $frontmatter.title }}\n'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')
    const warnings: string[] = []
    siteConfig.logger = {
      ...siteConfig.logger,
      warn: (msg: string) => warnings.push(msg)
    }
    siteConfig.transformPageData = (pageData) => {
      pageData.frontmatter.title = 'New'
    }

    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render(src, file)
    expect(result.vueSrc).toContain('Old')
    expect(warnings.join('\n')).toContain('{{ $frontmatter.title }}')

    // keys only added by the transform are left to the runtime - no warning
    warnings.length = 0
    siteConfig.transformPageData = (pageData) => {
      pageData.frontmatter.added = 'later'
    }
    const src2 =
      '---\ntitle: Old\n---\n\n{{ $frontmatter.title }} {{ $frontmatter.added }}\n'
    await writeFile(file, src2)
    await render(src2, file)
    expect(warnings).toHaveLength(0)
  })
})

describe('node/markdownToVue vapor', () => {
  test.each([
    ['plain markdown', ''],
    ['default export', '<script>\nexport default { name: "Page" }\n</script>'],
    [
      'named default',
      '<script>\nconst Page = {}\nexport { Page as default }\n</script>'
    ],
    ['JavaScript', '<script lang="js">export const n = 1</script>'],
    ['empty setup', '<script setup></script>'],
    ['TypeScript', '<script lang="ts">export const n: number = 1</script>'],
    ['script setup', '<script setup lang="ts">const n: number = 1</script>'],
    ['script vapor', '<script vapor>const n = 1</script>']
  ])('compiles %s as a Vapor page', async (_, script) => {
    const render = await createRenderFn()
    const filename = `${process.cwd()}/index.md`
    const { vueSrc } = await render(`${script}\n\n# Hello`, filename)
    const { descriptor, errors } = parse(vueSrc, { filename })
    expect(errors).toEqual([])
    expect(descriptor.vapor).toBe(true)
    const { content } = compileScript(descriptor, {
      id: 'page',
      inlineTemplate: true
    })
    expect(content).toMatch(/__vapor: true|defineVaporComponent/)
    expect(content).toContain('export const __pageData')
    if (script.includes('const n')) expect(content).toContain('const n')
  })
})

function createRenderFn() {
  return createMarkdownToVueRenderFn(
    process.cwd(),
    { cache: false },
    '/',
    false,
    false,
    createSiteConfig()
  )
}

function createSiteConfig(): SiteConfig {
  return {
    __dirty: true,
    pages: [],
    dynamicRoutes: [],
    rewrites: { map: {}, inv: {} },
    site: {
      base: '/',
      lang: 'en-US',
      dir: 'ltr',
      title: '',
      description: '',
      head: [],
      appearance: true,
      themeConfig: {},
      scrollOffset: 0,
      locales: {},
      router: { prefetchLinks: true }
    },
    vue: { features: { vapor: true } },
    ignoreDeadLinks: true
  } as unknown as SiteConfig
}
