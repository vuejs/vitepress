interface MarkdownToken {
  type: string
  content: string
  meta?: Record<string, unknown>
}

const badgeOpenRE = /^<Badge(?:\s|>|\/)/i
const badgeCloseRE = /^<\/Badge\s*>$/i
const selfClosingTagRE = /\/\s*>$/

export function getHeadingTokensText(tokens: MarkdownToken[] = []) {
  let result = ''
  let badgeDepth = 0

  for (const token of tokens) {
    if (token.meta?.isPermalinkSymbol) continue

    if (token.type === 'html_inline') {
      if (badgeOpenRE.test(token.content)) {
        if (!selfClosingTagRE.test(token.content)) badgeDepth++
      } else if (badgeCloseRE.test(token.content)) {
        badgeDepth = Math.max(0, badgeDepth - 1)
      }
      continue
    }

    if (badgeDepth || token.type === 'emoji') continue
    result += token.content
  }

  return result
}
