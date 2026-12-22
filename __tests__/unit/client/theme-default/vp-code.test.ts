import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { highlight } from 'node/markdown/plugins/highlight'
import postcss from 'postcss'

// with a `{ light, dark }` theme shiki runs with `defaultColor: false`, so it
// emits every token style as a `--shiki-<theme>-*` variable instead of a real
// declaration; each of those variables needs a binding in the theme css or the
// style is silently dropped

const css = readFileSync(
  fileURLToPath(
    new URL(
      '../../../../src/client/theme-default/styles/components/vp-code.css',
      import.meta.url
    )
  ),
  'utf8'
)

const selectors = {
  light: 'html:not(.dark) .shiki span',
  dark: '.dark .shiki span'
}

function declarations(selector: string): Record<string, string> {
  const found: Record<string, string> = {}
  postcss.parse(css).walkRules(selector, (rule) => {
    rule.walkDecls((decl) => {
      found[decl.prop] = decl.value
    })
  })
  return found
}

// the token styles live on the spans; `--shiki-<theme>-bg` is emitted on the
// `pre` instead and is styled separately
function variables(html: string, theme: string): string[] {
  const spans = Array.from(
    html.matchAll(/<span style="([^"]*)"/g),
    (m) => m[1]
  ).join(';')
  const matches = spans.matchAll(
    new RegExp(`--shiki-${theme}(?:-[a-z-]+)?(?=:)`, 'g')
  )
  return [...new Set(Array.from(matches, (m) => m[0]))].sort()
}

const italicTheme = (name: string) => ({
  name,
  type: 'dark' as const,
  colors: {},
  tokenColors: [
    {
      scope: ['comment'],
      settings: {
        foreground: '#BBBBBB',
        fontStyle: 'italic bold underline'
      }
    }
  ]
})

describe('client/theme-default/vp-code', () => {
  test.each(Object.entries(selectors))(
    'applies the %s font style variable',
    (theme, selector) => {
      expect(declarations(selector)['font-style']).toBe(
        `var(--shiki-${theme}-font-style, inherit)`
      )
    }
  )

  test('applies every token style variable shiki emits', async () => {
    const [render, dispose] = await highlight(
      { light: italicTheme('x'), dark: italicTheme('y') },
      {}
    )

    let html: string
    try {
      html = await render('// Comment', 'js', '')
    } finally {
      dispose()
    }

    for (const [theme, selector] of Object.entries(selectors)) {
      const emitted = variables(html, theme)
      expect(emitted).toEqual([
        `--shiki-${theme}`,
        `--shiki-${theme}-font-style`,
        `--shiki-${theme}-font-weight`,
        `--shiki-${theme}-text-decoration`
      ])

      const applied = declarations(selector)
      for (const variable of emitted) {
        const property =
          variable.slice(`--shiki-${theme}`.length).slice(1) || 'color'
        expect(applied[property]).toBe(`var(${variable}, inherit)`)
      }
    }
  })
})
