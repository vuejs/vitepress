import {
  createMarkdownRenderer,
  disposeMdItInstance,
  type MarkdownOptions
} from 'node/markdown/markdown'
import { highlight } from 'node/markdown/plugins/highlight'

async function renderFence(
  info: string,
  code: string,
  options: MarkdownOptions = {}
) {
  disposeMdItInstance()
  const md = await createMarkdownRenderer('.', options)
  return md.renderAsync(`\`\`\`${info}\n${code}\n\`\`\``)
}

describe('node/markdown/plugins/highlight', () => {
  test('passes color replacements through markdown options', async () => {
    const [render, dispose] = await highlight(
      { light: 'github-light', dark: 'github-dark' },
      {
        colorReplacements: {
          'github-light': {
            '#005cc5': '#000000'
          }
        }
      }
    )

    try {
      const html = await render('const a = 1', 'js', '')

      expect(html).toContain('--shiki-light:#000000')
      expect(html).toContain('--shiki-dark:#79B8FF')
      expect(html).not.toContain('--shiki-light:#005CC5')
    } finally {
      dispose()
    }
  })

  describe('languages with symbols in their name', () => {
    afterAll(() => disposeMdItInstance())

    test.each([
      ['c++', 'cpp', 'class Foo { public: int bar; };'],
      ['C++', 'cpp', 'class Foo { public: int bar; };'],
      ['c#', 'csharp', 'public record Foo(string Bar);'],
      ['f#', 'fsharp', 'let rec foo x = foo (x + 1)'],
      ['文言', 'wenyan', '吾有一數。曰三。書之。']
    ])('%s is highlighted and labelled as such', async (lang, id, code) => {
      for (const suffix of ['', '{1}', ' {1}', ':line-numbers=5 {1}', '-vue']) {
        const html = await renderFence(lang + suffix, code)
        expect(html).toContain(`<span class="lang">${lang}</span>`)
        // same output as with the id of the language
        expect(html.replaceAll(lang, id)).toBe(
          await renderFence(id + suffix, code)
        )
      }
    })

    test('can be given a label', async () => {
      const html = await renderFence('C#', 'var a = 1;', {
        languageLabel: { 'c#': 'CSharp' }
      })
      expect(html).toContain('<span class="lang">CSharp</span>')
    })

    test.each([
      ['html+erb', 'html'],
      ['objective-c++', 'objective-c']
    ])('%s is still read as %s', async (info, lang) => {
      const html = await renderFence(info, 'int a;')
      expect(html).toContain(`<span class="lang">${lang}</span>`)
    })
  })
})
