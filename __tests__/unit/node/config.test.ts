import type { MarkdownItAsync } from 'markdown-it-async'
import {
  mergeConfig,
  normalizeAssetsBase,
  normalizeSiteBase,
  resolveSiteData,
  type UserConfig
} from 'node/config'

describe('node/config', () => {
  test('merges markdown hooks from extended configs', async () => {
    const calls: string[] = []
    const md = {} as MarkdownItAsync

    const merged = mergeConfig<UserConfig, UserConfig>(
      {
        markdown: {
          lineNumbers: true,
          preConfig() {
            calls.push('base-pre')
          },
          config() {
            calls.push('base')
          }
        }
      },
      {
        markdown: {
          attrs: {
            allowed: ['id']
          },
          async preConfig() {
            calls.push('extended-pre')
          },
          async config() {
            calls.push('extended')
          }
        }
      }
    )

    expect(merged.markdown?.lineNumbers).toBe(true)
    expect(merged.markdown?.attrs).toEqual({
      allowed: ['id']
    })

    await merged.markdown?.preConfig?.(md)
    await merged.markdown?.config?.(md)

    expect(calls).toEqual(['base-pre', 'extended-pre', 'base', 'extended'])
  })

  test('keeps one-sided markdown hooks when the other config omits them', async () => {
    const calls: string[] = []
    const md = {} as MarkdownItAsync

    const merged = mergeConfig<UserConfig, UserConfig>(
      {
        markdown: {
          preConfig() {
            calls.push('base-pre')
          }
        }
      },
      {
        markdown: {
          config() {
            calls.push('extended')
          }
        }
      }
    )

    await merged.markdown?.preConfig?.(md)
    await merged.markdown?.config?.(md)

    expect(calls).toEqual(['base-pre', 'extended'])
  })
})

describe('node/config color-scheme declaration', () => {
  const colorSchemeMeta = async (appearance?: UserConfig['appearance']) => {
    const siteData = await resolveSiteData('', { appearance })
    return siteData.head.filter(
      (tag) => tag[0] === 'meta' && tag[1]?.name === 'color-scheme'
    )
  }

  test('declares light dark when appearance is enabled', async () => {
    for (const appearance of [
      undefined,
      true,
      'dark',
      'force-auto',
      { initialValue: 'dark' }
    ] as UserConfig['appearance'][]) {
      expect(await colorSchemeMeta(appearance)).toEqual([
        ['meta', { name: 'color-scheme', content: 'light dark' }]
      ])
    }
  })

  test('declares dark only when appearance is force-dark', async () => {
    expect(await colorSchemeMeta('force-dark')).toEqual([
      ['meta', { name: 'color-scheme', content: 'dark only' }]
    ])
  })

  test('declares light only to opt out when appearance is disabled', async () => {
    expect(await colorSchemeMeta(false)).toEqual([
      ['meta', { name: 'color-scheme', content: 'light only' }]
    ])
  })

  test('allows user head to override the default declaration', async () => {
    const siteData = await resolveSiteData('', {
      head: [['meta', { name: 'color-scheme', content: 'dark only' }]]
    })
    expect(
      siteData.head.filter(
        (tag) => tag[0] === 'meta' && tag[1]?.name === 'color-scheme'
      )
    ).toEqual([['meta', { name: 'color-scheme', content: 'dark only' }]])
  })
})

describe('node/config base normalization', () => {
  describe('normalizeSiteBase', () => {
    test('defaults to / and appends the trailing slash', () => {
      expect(normalizeSiteBase(undefined)).toBe('/')
      expect(normalizeSiteBase('')).toBe('/')
      expect(normalizeSiteBase('/docs')).toBe('/docs/')
      expect(normalizeSiteBase('/docs/')).toBe('/docs/')
    })

    test('coerces a leading slash onto path bases', () => {
      expect(normalizeSiteBase('docs')).toBe('/docs/')
      expect(normalizeSiteBase('docs/')).toBe('/docs/')
      expect(normalizeSiteBase('https://example.com/x')).toBe(
        'https://example.com/x/'
      )
      expect(normalizeSiteBase('//cdn.example.com/')).toBe('//cdn.example.com/')
    })

    test('normalizes relative forms to ./', () => {
      expect(normalizeSiteBase('.')).toBe('./')
      expect(normalizeSiteBase('./')).toBe('./')
    })

    test('rejects relative bases with a subpath', () => {
      expect(() => normalizeSiteBase('./docs/')).toThrow(/relative base/)
      expect(() => normalizeSiteBase('../x')).toThrow(/relative base/)
    })
  })

  describe('normalizeAssetsBase', () => {
    test('accepts absolute urls, protocol-relative urls and paths', () => {
      expect(normalizeAssetsBase('https://cdn.example.com')).toBe(
        'https://cdn.example.com/'
      )
      expect(normalizeAssetsBase('//cdn.example.com/x')).toBe(
        '//cdn.example.com/x/'
      )
      expect(normalizeAssetsBase('/cdn/')).toBe('/cdn/')
    })

    test('rejects relative values', () => {
      expect(() => normalizeAssetsBase('./cdn/')).toThrow(/assetsBase/)
      expect(() => normalizeAssetsBase('cdn/')).toThrow(/assetsBase/)
    })
  })
})
