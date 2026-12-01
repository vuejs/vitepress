import path from 'node:path'

import { prefixRegex } from '@rolldown/pluginutils'
import MiniSearch from 'minisearch'
import { createDebug } from 'obug'
import c from 'picocolors'
import type { Plugin, ViteDevServer } from 'vite'

import type { SiteConfig } from '../config'
import type { DefaultTheme } from '../defaultTheme'
import {
  createMarkdownRenderer,
  mergeMarkdownLocales
} from '../markdown/markdown'
import type { createMarkdownToVueRenderFn } from '../markdownToVue'
import {
  getLocaleForPath,
  slash,
  tokenizeSearchText,
  type MarkdownEnv
} from '../shared'
import { readTextFile } from '../utils/fs'

const debug = createDebug('vitepress:local-search')

const LOCAL_SEARCH_INDEX_ID = '@localSearchIndex'
const LOCAL_SEARCH_INDEX_REQUEST_PATH = '/' + LOCAL_SEARCH_INDEX_ID

const headingRegex = /<h(\d*).*?>(.*?<a.*? href="#.*?".*?>.*?<\/a>)<\/h\1>/gi
const headingContentRegex = /(.*)<a.*? href="#(.*?)".*?>.*?<\/a>/i

interface IndexObject {
  id: string
  text: string
  title: string
  titles: string[]
}

export async function localSearchPlugin(
  siteConfig: SiteConfig<DefaultTheme.Config>,
  ssr = false,
  getPageRenderFn?: () =>
    Awaited<ReturnType<typeof createMarkdownToVueRenderFn>> | undefined
): Promise<Plugin> {
  if (siteConfig.site.themeConfig?.search?.provider !== 'local') {
    return {
      name: 'vitepress:local-search',
      resolveId: {
        filter: { id: prefixRegex(LOCAL_SEARCH_INDEX_ID) },
        handler() {
          return LOCAL_SEARCH_INDEX_REQUEST_PATH
        }
      },
      load: {
        filter: { id: prefixRegex(LOCAL_SEARCH_INDEX_REQUEST_PATH) },
        handler() {
          return `export default '{}'`
        }
      }
    }
  }

  // created in configResolved to use the resolved publicDir
  let md: Awaited<ReturnType<typeof createMarkdownRenderer>>

  const options = siteConfig.site.themeConfig.search.options || {}

  async function render(file: string, localeIndex: string) {
    const { srcDir, cleanUrls = false } = siteConfig
    const relativePath = slash(path.relative(srcDir, file))
    const env: MarkdownEnv = {
      path: file,
      relativePath,
      cleanUrls,
      localeIndex
    }
    const raw = await readTextFile(file).catch((e) => {
      if (e.code === 'ENOENT') {
        debug(`File not found: ${file}`)
        return ''
      }
      throw e
    })
    if (options._render) {
      return options._render(raw, env, md)
    }
    const renderPage = getReusablePageRender(relativePath)
    if (renderPage) {
      // same renderer and source as the page itself, so take its html (and
      // its compile cache) instead of rendering the markdown again
      return (await renderPage(raw, slash(file))).searchHtml ?? ''
    }
    const html = await md.renderAsync(raw, env)
    return env.frontmatter?.search === false ? '' : html
  }

  // builds only: in dev this would compile every page through the page
  // pipeline at startup. a custom splitter keeps getting the html it gets
  // today, as the page render can differ in link urls
  function getReusablePageRender(relativePath: string) {
    if (
      server ||
      options.miniSearch?._splitIntoSections ||
      siteConfig.markdown?.cache === false ||
      // the page source of a dynamic route is not the file on disk
      siteConfig.dynamicRoutes.some((r) => r.path === relativePath)
    )
      return
    return getPageRenderFn?.()
  }

  const indexByLocales = new Map<string, MiniSearch<IndexObject>>()

  function getIndexByLocale(locale: string) {
    let index = indexByLocales.get(locale)
    if (!index) {
      index = new MiniSearch<IndexObject>({
        fields: ['title', 'titles', 'text'],
        storeFields: ['title', 'titles'],
        tokenize: tokenizeSearchText,
        ...options.miniSearch?.options
      })
      indexByLocales.set(locale, index)
    }
    return index
  }

  let server: ViteDevServer | undefined
  let pending: Promise<void>

  let indexVersion = 0

  function onIndexUpdated() {
    if (!server) return
    // bust the per-locale import urls emitted below — the browser module
    // cache and the transform cache would otherwise serve the old index
    indexVersion++
    server.moduleGraph.onFileChange(LOCAL_SEARCH_INDEX_REQUEST_PATH)
    // HMR
    const mod = server.moduleGraph.getModuleById(
      LOCAL_SEARCH_INDEX_REQUEST_PATH
    )
    if (!mod) return
    server.ws.send({
      type: 'update',
      updates: [
        {
          acceptedPath: mod.url,
          path: mod.url,
          timestamp: Date.now(),
          type: 'js-update'
        }
      ]
    })
  }

  function getDocId(file: string) {
    let relFile = slash(path.relative(siteConfig.srcDir, file))
    relFile = siteConfig.rewrites.map[relFile] || relFile
    // site-relative — the search box applies the runtime base on use, so
    // the same index works for absolute and relative bases
    let id = '/' + relFile
    id = id.replace(/(^|\/)index\.md$/, '$1')
    id = id.replace(/\.md$/, siteConfig.cleanUrls ? '' : '.html')
    return id
  }

  async function indexFile(page: string) {
    const file = path.join(siteConfig.srcDir, page)
    // get file metadata
    const fileId = getDocId(file)
    const locale = getLocaleForPath(
      siteConfig.site,
      siteConfig.rewrites.map[page] || page
    )
    const index = getIndexByLocale(locale)
    // retrieve file and split into "sections"
    let html: string
    try {
      html = await render(file, locale)
    } catch (e) {
      // in dev this runs unawaited, so a page that fails to render must not
      // reject and take the server down with it — the page reports the error
      // itself through the markdown transform
      siteConfig.logger.warn(
        c.yellow(`Failed to index ${page} for search: ${(e as Error).message}`)
      )
      return
    }
    if (!html) return
    const sections =
      // user provided generator
      (await options.miniSearch?._splitIntoSections?.(file, html)) ??
      // default implementation
      splitPageIntoSections(html)
    // add sections to the locale index
    for await (const section of sections) {
      if (!section || !(section.text || section.titles)) break
      const { anchor, text, titles } = section
      const id = anchor ? [fileId, anchor].join('#') : fileId
      index.has(id) && index.discard(id)
      index.add({
        id,
        text,
        title: titles.at(-1)!,
        titles: titles.slice(0, -1)
      })
    }
  }

  async function scanForBuild() {
    debug('🔍️ Indexing files for search...')
    for (const page of siteConfig.pages) {
      await indexFile(page)
    }
    debug('✅ Indexing finished...')
  }

  return {
    name: 'vitepress:local-search',

    async configResolved(config) {
      // fold in `locales.*.markdown` like markdownToVue does — the renderer
      // is a singleton, so whichever configResolved hook creates it first
      // must pass the complete options (#5350)
      md = await createMarkdownRenderer(
        siteConfig.srcDir,
        mergeMarkdownLocales(siteConfig.markdown, siteConfig.site.locales),
        siteConfig.site.base,
        siteConfig.logger,
        config.publicDir
      )
    },

    config() {
      return {
        optimizeDeps: {
          include: [
            'vitepress > @vueuse/integrations/useFocusTrap',
            'vitepress > mark.js/src/vanilla.js',
            'vitepress > minisearch'
          ]
        }
      }
    },

    configureServer(_server) {
      server = _server
      pending = scanForBuild().then(onIndexUpdated)
    },

    resolveId: {
      filter: { id: prefixRegex(LOCAL_SEARCH_INDEX_ID) },
      handler(id) {
        return `/${id}`
      }
    },

    load: {
      filter: { id: prefixRegex(LOCAL_SEARCH_INDEX_REQUEST_PATH) },
      async handler(id) {
        if (id === LOCAL_SEARCH_INDEX_REQUEST_PATH) {
          // the index is only read in the browser, skip rendering every page
          // again for the ssr bundle
          if (ssr) return 'export default {}'
          await pending
          if (process.env.NODE_ENV === 'production') {
            await scanForBuild()
          }
          let records: string[] = []
          for (const [locale] of indexByLocales) {
            records.push(
              `${JSON.stringify(
                locale
              )}: () => import('${LOCAL_SEARCH_INDEX_ID}${locale}${
                server ? `?v=${indexVersion}` : ''
              }')`
            )
          }
          return `export default {${records.join(',')}}`
        } else {
          await pending
          return `export default ${JSON.stringify(
            JSON.stringify(
              indexByLocales.get(
                id
                  .replace(LOCAL_SEARCH_INDEX_REQUEST_PATH, '')
                  .replace(/\?.*$/, '')
              ) ?? {}
            )
          )}`
        }
      }
    },

    async hotUpdate({ file }) {
      if (this.environment.name !== 'client') return

      if (file.endsWith('.md')) {
        const page = slash(path.relative(siteConfig.srcDir, file))
        // only index actual pages, not includes or route templates
        if (siteConfig.pages.includes(page)) {
          await indexFile(page)
          debug('🔍️ Updated', file)
          onIndexUpdated()
        }
      }
    }
  }
}

/**
 * Splits HTML into sections based on headings
 */
function* splitPageIntoSections(html: string) {
  const result = html.split(headingRegex)
  result.shift()
  let parentTitles: string[] = []
  for (let i = 0; i < result.length; i += 3) {
    const level = parseInt(result[i]) - 1
    const heading = result[i + 1]
    const headingResult = headingContentRegex.exec(heading)
    const title = clearHtmlTags(headingResult?.[1] ?? '').trim()
    const anchor = headingResult?.[2] ?? ''
    const content = result[i + 2]
    if (!title || !content) continue
    let titles = parentTitles.slice(0, level)
    titles[level] = title
    titles = titles.filter(Boolean)
    yield { anchor, titles, text: getSearchableText(content) }
    if (level === 0) {
      parentTitles = [title]
    } else {
      parentTitles[level] = title
    }
  }
}

function getSearchableText(content: string) {
  content = clearHtmlTags(content)
  return content
}

function clearHtmlTags(str: string) {
  return str.replace(/<[^>]*>/g, '')
}
