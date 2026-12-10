import type { MarkdownItAsync } from 'markdown-it-async'
import {
  mergeConfig,
  mergeThemeConfig,
  normalizeAssetsBase,
  normalizeSiteBase,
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

  describe('mergeThemeConfig', () => {
    test('deep-merges theme defaults under the site config', () => {
      const merged = mergeThemeConfig(
        {
          outline: { level: [2, 3] },
          docFooter: { prev: 'theme-prev', next: 'theme-next' },
          minimalism: {
            postsDir: 'posts',
            home: { recentLimit: 8, showSummary: true }
          }
        },
        {
          minimalism: { home: { recentLimit: 3 } }
        }
      )

      expect(merged).toEqual({
        outline: { level: [2, 3] },
        docFooter: { prev: 'theme-prev', next: 'theme-next' },
        minimalism: {
          postsDir: 'posts',
          home: { recentLimit: 3, showSummary: true }
        }
      })
    })

    test('replaces arrays and non-plain-object values wholesale', () => {
      const merged = mergeThemeConfig(
        {
          outline: { level: [2, 3] },
          nav: [{ text: 'Theme', link: '/theme' }]
        },
        {
          outline: { level: [2, 4] },
          nav: [{ text: 'Site', link: '/site' }]
        }
      )

      expect(merged.outline.level).toEqual([2, 4])
      expect(merged.nav).toEqual([{ text: 'Site', link: '/site' }])
    })

    test('lets the site unset a theme default with undefined skipped keys', () => {
      const merged = mergeThemeConfig(
        { docFooter: { prev: 'theme-prev', next: 'theme-next' } },
        {}
      )

      expect(merged).toEqual({
        docFooter: { prev: 'theme-prev', next: 'theme-next' }
      })
    })

    test('falls back to the single defined layer', () => {
      expect(mergeThemeConfig(undefined, { a: 1 })).toEqual({ a: 1 })
      expect(mergeThemeConfig({ a: 1 }, undefined)).toEqual({ a: 1 })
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
