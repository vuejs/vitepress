import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { resolveConfig } from 'node/config'
import { disposeMdItInstance } from 'node/markdown/markdown'
import { createMarkdownToVueRenderFn } from 'node/markdownToVue'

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

  test('suppresses matching missing snippet files', async () => {
    disposeMdItInstance()
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-snippet-ignore-'))

    const file = path.join(root, 'index.md')
    const src = '[Broken](./broken.md)\n\n<<< ./broken.json\n'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')
    siteConfig.ignoreDeadLinks = [(link) => link.includes('broken')]

    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render(src, file)

    expect(result.deadLinks).toEqual([])
  })

  test('does not suppress non-matching missing snippet files', async () => {
    disposeMdItInstance()
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-snippet-ignore-'))

    const file = path.join(root, 'index.md')
    const src = '<<< ./missing.json\n'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')
    siteConfig.ignoreDeadLinks = [(link) => link.includes('broken')]

    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    await expect(render(src, file)).rejects.toThrow(
      /Code snippet path not found/
    )
  })

  test('treats Markdown-looking text inside code snippets as code', async () => {
    disposeMdItInstance()
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-snippet-content-'))

    await mkdir(path.join(root, 'snippets'))
    await writeFile(
      path.join(root, 'snippets/example.md'),
      '[Broken](./missing.md)\n'
    )

    const file = path.join(root, 'index.md')
    const src = '<<< ./snippets/example.md\n'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')
    siteConfig.ignoreDeadLinks = [(link) => link.includes('broken')]

    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render(src, file)

    expect(result.deadLinks).toEqual([])
    expect(result.vueSrc).toContain('Broken')
    expect(result.vueSrc).toContain('./missing.md')
    expect(result.vueSrc).not.toContain('href="./missing.md"')
  })

  test('preserves snippet silent mode for missing files', async () => {
    disposeMdItInstance()
    root = await mkdtemp(path.join(tmpdir(), 'vitepress-snippet-silent-'))

    const file = path.join(root, 'index.md')
    const src = '<<< ./missing.json\n'
    await writeFile(file, src)

    const siteConfig = await resolveConfig(root, 'build', 'production')

    const render = await createMarkdownToVueRenderFn(
      siteConfig.srcDir,
      { cache: false, snippet: { silent: true } },
      '/',
      false,
      false,
      siteConfig
    )

    const result = await render(src, file)

    expect(result.vueSrc).not.toContain('<pre')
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
