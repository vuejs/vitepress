import { readFileSync } from 'node:fs'
import { parse } from 'postcss'

const source = readFileSync(
  new URL(
    '../../../../../src/client/theme-default/components/VPTeamMembersItem.vue',
    import.meta.url
  ),
  'utf-8'
)
const css = parse(source.match(/<style scoped>([\s\S]*?)<\/style>/)![1])
function declaration(selector: string, property: string) {
  let value: string | undefined
  css.walkRules(selector, (rule) => {
    rule.walkDecls(property, (decl) => {
      value = decl.value
    })
  })
  return value
}

describe('team card social link alignment', () => {
  test.each(['.profile', '.data'])(
    '%s grows as a vertical layout',
    (selector) => {
      expect(declaration(selector, 'display')).toBe('flex')
      expect(declaration(selector, 'flex-direction')).toBe('column')
      expect(declaration(selector, 'flex-grow')).toBe('1')
    }
  )
  test.each(['small', 'medium'])(
    'the %s card preserves the automatic top margin',
    (size) => {
      // The size-specific shorthand wins over the shared .links rule.
      expect(
        declaration(`.VPTeamMembersItem.${size} .links`, 'margin')
      ).toMatch(/^auto\s/)
    }
  )
})
