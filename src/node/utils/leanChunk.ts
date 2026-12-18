// The lean page chunk hydrates existing HTML. Mark static HTML in the
// compiled markdown module before bundling, then strip it in generateBundle.
// Imported components may mount later and still need their own static HTML.

// a double- or single-quoted string literal, escapes included
const stringLiteral = /"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'/.source

// the static html argument: one string literal, or several
// joined with `+` around hoisted asset imports (vue emits
// `"<img src=\"" + _imports_0 + "\">"`, and the bundler may inline such a
// constant as one more literal). Match each literal up to its own closing
// quote to preserve code between calls on the same line (#5553).
const staticHtml = String.raw`(?:${stringLiteral})(?:\s*\+\s*(?:[\w$]+\s*\+\s*)*(?:${stringLiteral}))*`
const staticHtmlRE = new RegExp(
  String.raw`\b(_?createStaticVNode\()(${staticHtml})(\s*,\s*\d+\s*\))`,
  'g'
)
// Only the compiler's third argument marks a pure-static Vapor template.
const vaporStaticHtmlRE = new RegExp(
  String.raw`\b(_?template\()(${staticHtml})(\s*,\s*(?:true|false)\s*,\s*true\s*\))`,
  'g'
)

// the markers survive minification, which may re-quote or fold the literals
const staticStripRE = /['"`]__VP_STATIC_START__[^]*?__VP_STATIC_END__['"`]/g
const staticRestoreRE = /__VP_STATIC_(START|END)__/g

export function injectStaticMarkers(code: string, vapor = false): string {
  return code.replace(
    vapor ? vaporStaticHtmlRE : staticHtmlRE,
    (_, start: string, html: string, end: string) =>
      `${start}${html[0]}__VP_STATIC_START__${html.slice(1, -1)}__VP_STATIC_END__${html.slice(-1)}${end}`
  )
}

export function stripStaticContent(code: string): string {
  return code.replace(staticStripRE, '""')
}

export function removeStaticMarkers(code: string): string {
  return code.replace(staticRestoreRE, '')
}
