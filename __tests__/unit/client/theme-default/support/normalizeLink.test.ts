import { normalizeLink } from 'client/theme-default/support/utils'

const site = { base: '/', cleanUrls: false }

vi.mock('vitepress', () => ({
  useData: () => ({ site: { value: site } }),
  withBase: (path: string) => path
}))

describe('normalizeLink', () => {
  test.each([false, true])(
    'keeps dollar signs literal in paths, queries and hashes (cleanUrls: %s)',
    (cleanUrls) => {
      site.cleanUrls = cleanUrls
      const ext = cleanUrls ? '' : '.html'
      expect(normalizeLink('./price.md?currency=$1')).toBe(
        `./price${ext}?currency=$1`
      )
      expect(normalizeLink('/fees/$$.md#cost-$&')).toBe(
        `/fees/$$${ext}#cost-$&`
      )
    }
  )
})
