import {
  createMarkdownRenderer,
  disposeMdItInstance,
  type MarkdownOptions
} from 'node/markdown/markdown'

async function render(src: string, options: MarkdownOptions = {}) {
  const md = await createMarkdownRenderer('.', options)
  return md.renderAsync(src)
}

function numbers(html: string) {
  return Array.from(
    html.matchAll(/<span class="line-number">(\d*)<\/span><br>/g),
    (match) => match[1]
  )
}

describe('node/markdown/plugins/lineNumbers', () => {
  afterEach(disposeMdItInstance)

  test('keeps a blank gutter row for deletions and counts additions', async () => {
    const html = await render(
      [
        '```js:line-numbers=8',
        'function square(x) {',
        '  log(x) // [!code --]',
        '  return x // [!code --]',
        '  return x * x // [!code ++]',
        '}',
        '```'
      ].join('\n')
    )

    expect(html).toContain('diff remove')
    expect(html).toContain('line-numbers-mode')
    expect(numbers(html)).toEqual(['8', '', '', '9', '10'])
  })

  test('uses rendered rows for range annotations and escaped markers', async () => {
    const html = await render(
      [
        '```js',
        '// [!code --:2]',
        'first()',
        'second()',
        '',
        'const message = "// [!!code --]"',
        '```',
        '',
        '```js:no-line-numbers',
        'last()',
        '```'
      ].join('\n'),
      { lineNumbers: true }
    )

    expect(numbers(html)).toEqual(['', '', '1', '2'])
  })

  test('keeps numbering independent across fences', async () => {
    const html = await render(
      '```js:line-numbers\nold() // [!code --]\n```\n\n```js:line-numbers\nnext()\n```'
    )

    expect(numbers(html)).toEqual(['', '1'])
  })

  test('does not add a gutter when the wrapper is disabled', async () => {
    const html = await render('```js:line-numbers\nx()\n```', {
      preWrapper: false
    })

    expect(html).not.toContain('line-numbers-wrapper')
  })

  test('keeps numbering when a plugin replaces the highlighter', async () => {
    const html = await render('```js\na\nb\n```', {
      lineNumbers: true,
      config(md) {
        md.options.highlight = (code: string) => code.trimEnd()
      }
    })

    expect(numbers(html)).toEqual(['1', '2'])
  })

  test('keeps plain line numbers with a custom highlighter', async () => {
    const html = await render('```js:line-numbers=4\na\nb\n```', {
      highlight: async (code) => code
    })

    expect(numbers(html)).toEqual(['4', '5'])
  })
})
