import type { MarkdownItAsync } from 'markdown-it-async'
import type { ShikiTransformer } from 'shiki'

export function getLineNumberStart(info: string, enable = false) {
  if (
    (!enable && !/:line-numbers\b/.test(info)) ||
    (enable && /:no-line-numbers\b/.test(info))
  ) {
    return
  }

  return Number(info.match(/=(\d+)/)?.[1] ?? 1)
}

function renderLineNumbers(start: number, removed: boolean[]) {
  const numbers = removed
    .map(
      (skip) => `<span class="line-number">${skip ? '' : start++}</span><br>`
    )
    .join('')

  return `<div class="line-numbers-wrapper" aria-hidden="true">${numbers}</div>`
}

// The fence renderer only sees a markdown-it-async placeholder. Count rows
// after Shiki has processed diff ranges and removed standalone annotations.
export function transformerLineNumbers(start: number): ShikiTransformer {
  let gutter = ''
  return {
    name: 'vitepress:line-numbers',
    code(node) {
      const removed = node.children
        .filter((line) => line.type === 'element')
        .map((line) => {
          const classes = line.properties.class
          return (
            Array.isArray(classes) &&
            classes.includes('diff') &&
            classes.includes('remove')
          )
        })
      gutter = renderLineNumbers(start, removed)
    },
    postprocess(html) {
      return html + gutter
    }
  }
}

// Must be applied after preWrapperPlugin.
export const lineNumberPlugin = (
  md: MarkdownItAsync,
  enable = false,
  getShikiCalls: () => number
) => {
  const fence = md.renderer.rules.fence!
  md.renderer.rules.fence = (...args) => {
    const before = getShikiCalls()
    const rawCode = fence(...args)
    const [tokens, idx] = args
    const start = getLineNumberStart(tokens[idx].info, enable)
    if (start === undefined) return rawCode

    const wrapped = rawCode.replace(
      /"(language-[^"]*?)"/,
      '"$1 line-numbers-mode"'
    )
    // The fence calls highlight synchronously, even for async output.
    if (getShikiCalls() !== before) return wrapped

    // Custom highlighters don't run the Shiki transformer.
    const code = rawCode.slice(
      rawCode.indexOf('<code'),
      rawCode.indexOf('</code>')
    )
    const gutter = renderLineNumbers(
      start,
      code.split('\n').map(() => false)
    )
    return wrapped.replace(/<\/div>$/, `${gutter}</div>`)
  }
}
