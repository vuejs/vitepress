import path from 'node:path'
import { resolvePageEntries } from 'node/build/bundle'

describe('page entries', () => {
  const srcDir = process.cwd()
  const pages = ['guide/api.md', 'guide_api.md']

  test.each([
    ['guide/api.md', 'guide_api.md'],
    ['guide/api.md', 'guide/API.md'],
    ['_guide.md', 'guide.md']
  ])('rejects %s and %s before bundling', (first, second) => {
    expect(() =>
      resolvePageEntries({
        srcDir,
        pages: [first, second],
        rewrites: { map: {}, inv: {} }
      })
    ).toThrow(`Conflicting page entries: "${first}" and "${second}"`)
  })

  test('a rewrite can disambiguate two source paths', () => {
    expect(
      resolvePageEntries({
        srcDir,
        pages,
        rewrites: { map: { 'guide_api.md': 'reference.md' }, inv: {} }
      })
    ).toEqual({
      'guide_api.md': path.resolve(srcDir, 'guide/api.md'),
      'reference.md': path.resolve(srcDir, 'guide_api.md')
    })
  })
})
