import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import pMap from 'p-map'
import {
  build,
  normalizePath,
  type BuildOptions,
  type Rolldown,
  type InlineConfig as ViteInlineConfig
} from 'vite'

import { APP_PATH } from '../alias'
import type { SiteConfig } from '../config'
import { createVitePressPlugin, type PageMeta } from '../plugin'
import {
  RELATIVE_BASE_SENTINEL,
  escapeRegExp,
  isRelativeBase,
  sanitizeFileName,
  slash
} from '../shared'
import { buildMPAClient } from './buildMPAClient'

// https://github.com/vitejs/vite/blob/a55d0b34400e3360c4100d05e422ae9cf10fa07b/packages/vite/src/node/constants.ts#L50
const CSS_LANGS_RE =
  /\.(css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/

const clientDir = normalizePath(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../client')
)

// these deps are also being used in the client code (outside of the theme)
// exclude them from the theme chunk so there is no circular dependency
const excludedModules = [
  '/@siteData',
  'node_modules/@vueuse/core/',
  'node_modules/@vueuse/shared/',
  'node_modules/vue/',
  clientDir
]

const cache = new Map<string, boolean>()
const cacheTheme = new Map<string, boolean>()

export function resolvePageEntries(
  config: Pick<SiteConfig, 'pages' | 'rewrites' | 'srcDir'>
) {
  // define custom rolldown input
  // this is a multi-entry build - every page is considered an entry chunk
  // the loading is done via filename conversion rules so that the
  // metadata doesn't need to be included in the main chunk.
  const input: Record<string, string> = {}
  const entries = new Map<string, string>()
  config.pages.forEach((file) => {
    // page filename conversion
    // foo/bar.md -> foo_bar.md
    const alias = config.rewrites.map[file] || file
    const name = slash(alias).replace(/\//g, '_')
    // SSR uses sanitized filenames and the client looks up hashes in lowercase.
    const key = sanitizeFileName(name).toLowerCase()
    const previous = entries.get(key)
    if (previous !== undefined && previous !== file) {
      throw new Error(
        `Conflicting page entries: "${previous}" and "${file}" both map to "${key}". Rename or rewrite one of them.`
      )
    }
    entries.set(key, file)
    input[name] = path.resolve(config.srcDir, file)
  })
  return input
}

// bundles the VitePress app for both client AND server.
export async function bundle(
  config: SiteConfig,
  options: BuildOptions,
  pageMetaMap?: Record<string, PageMeta>
): Promise<{
  clientResult: Rolldown.RolldownOutput | null
  serverResult: Rolldown.RolldownOutput
  pageToHashMap: Record<string, string>
}> {
  const pageToHashMap = Object.create(null) as Record<string, string>
  const clientJSMap = Object.create(null) as Record<string, string>

  const input = resolvePageEntries(config)

  const themeEntryRE = new RegExp(
    `^${escapeRegExp(slash(path.resolve(config.themeDir, 'index.js'))).slice(0, -2)}m?(j|t)s`
  )

  // resolve options to pass to vite
  const {
    rollupOptions,
    rolldownOptions = rollupOptions,
    ...restOptions
  } = options

  const relativeBase = isRelativeBase(config.site.base)

  // with assetsShards, page chunks and assets spread over `assetsDir/<n>/`
  // (shared chunks stay in `chunks/`) for hosts that cap the files per
  // directory. the shard depends only on the name, so unchanged files keep
  // their url across builds. assets get the same names in the server build,
  // which renders their urls into the html.
  const shard = (name = '') =>
    config.assetsShards
      ? `${createHash('sha256').update(name).digest().readUInt32BE(0) % config.assetsShards}/`
      : ''

  const resolveViteConfig = async (
    ssr: boolean
  ): Promise<ViteInlineConfig> => ({
    root: config.srcDir,
    cacheDir: config.cacheDir,
    // the client build relativizes its own asset URLs natively; the SSR
    // build renders into per-page HTML, so it gets the sentinel base that
    // renderPage swaps for each page's ../-prefix
    base: ssr && relativeBase ? RELATIVE_BASE_SENTINEL : config.site.base,
    logLevel: config.vite?.logLevel ?? 'warn',
    plugins: await createVitePressPlugin(
      config,
      ssr,
      pageToHashMap,
      clientJSMap,
      pageMetaMap
    ),
    ssr: { noExternal: ['vitepress', '@docsearch/css'] },
    build: {
      ...restOptions,
      emptyOutDir: true,
      ssr,
      ssrEmitAssets: config.mpa,
      minify: ssr ? !!config.mpa : (options.minify ?? !process.env.DEBUG),
      outDir: ssr ? config.tempDir : config.outDir,
      cssCodeSplit: false,
      rolldownOptions: {
        ...rolldownOptions,
        input: {
          // use different entry based on ssr or not
          app: path.resolve(APP_PATH, ssr ? 'ssr.js' : 'index.js'),
          ...input
        },
        // important so that each page chunk and the index export things for
        // each other
        preserveEntrySignatures: 'allow-extension',
        output: {
          sanitizeFileName,
          ...rolldownOptions?.output,
          assetFileNames: (asset) =>
            `${config.assetsDir}/${shard(asset.names[0])}[name].[hash].[ext]`,
          ...(ssr
            ? {
                entryFileNames: '[name].js',
                chunkFileNames: '[name].[hash].js'
              }
            : {
                entryFileNames: (chunk) => {
                  // only page chunks are sharded; the app entry stays put
                  const dir = chunk.facadeModuleId?.endsWith('.md')
                    ? shard(chunk.name)
                    : ''
                  return `${config.assetsDir}/${dir}[name].[hash].js`
                },
                chunkFileNames(chunk) {
                  // avoid ads chunk being intercepted by adblock
                  return /(?:Carbon|BuySell)Ads/.test(chunk.name)
                    ? `${config.assetsDir}/chunks/[hash].js`
                    : `${config.assetsDir}/chunks/[name].[hash].js`
                },
                codeSplitting: {
                  groups: [{ name: chunkName.bind(null, themeEntryRE) }]
                }
              })
        },
        checks: { pluginTimings: false, ...rolldownOptions?.checks }
      }
    },
    configFile: config.vite?.configFile
  })

  let clientResult = config.mpa
    ? null
    : ((await build(await resolveViteConfig(false))) as Rolldown.RolldownOutput)
  const serverResult = (await build(
    await resolveViteConfig(true)
  )) as Rolldown.RolldownOutput

  if (config.mpa) {
    // FIXME: nothing ever empties outDir in MPA mode (no client build runs
    // with emptyOutDir, and buildMPAClient sets emptyOutDir: false), so
    // hashed assets of every kind accumulate across rebuilds into a dirty
    // output directory
    // in MPA mode, we need to copy over the non-js asset files from the
    // server build since there is no client-side build.
    await pMap(
      serverResult.output,
      async (chunk) => {
        if (!chunk.fileName.endsWith('.js')) {
          const tempPath = path.resolve(config.tempDir, chunk.fileName)
          const outPath = path.resolve(config.outDir, chunk.fileName)
          if (relativeBase && chunk.fileName.endsWith('.css')) {
            // the server build emits sentinel-based url()s; rewrite them
            // relative to the css file's own location
            const css = await readFile(tempPath, 'utf-8')
            const dir = path.posix.dirname(slash(chunk.fileName))
            const toRoot =
              dir === '.' ? './' : '../'.repeat(dir.split('/').length)
            await mkdir(path.dirname(outPath), { recursive: true })
            await writeFile(
              outPath,
              css.replaceAll(RELATIVE_BASE_SENTINEL, toRoot)
            )
          } else {
            await cp(tempPath, outPath)
          }
        }
      },
      { concurrency: config.buildConcurrency }
    )

    // also copy over public dir
    const { publicDir } = config
    if (publicDir && fs.existsSync(publicDir)) {
      // dereference symlinks like vite's own publicDir copy does, and so that
      // copying over an existing symlinked file does not fail with EEXIST
      await cp(publicDir, config.outDir, { recursive: true, dereference: true })
    }

    // build <script client> bundle
    if (Object.keys(clientJSMap).length) {
      clientResult = await buildMPAClient(clientJSMap, config)
    }
  }

  // sort pageToHashMap to ensure stable output
  const sortedPageToHashMap = Object.create(null) as Record<string, string>
  Object.keys(pageToHashMap)
    .sort()
    .forEach((key) => {
      sortedPageToHashMap[key] = pageToHashMap[key]
    })

  return { clientResult, serverResult, pageToHashMap: sortedPageToHashMap }
}

function chunkName(
  themeEntryRE: RegExp,
  id: string,
  ctx: { getModuleInfo: Rolldown.GetModuleInfo }
): string | undefined {
  const getModuleInfo = ctx.getModuleInfo.bind(ctx)

  // avoid emitting multiple files for assets
  // see: https://github.com/rolldown/rolldown/issues/4246
  if (getModuleInfo(id)?.meta['vite:asset']) {
    return 'assets'
  }

  // move known framework code into a stable chunk so that
  // custom theme changes do not invalidate hash for all pages
  if (
    id.startsWith('\0vite') ||
    id.includes('plugin-vue:export-helper') ||
    (id.includes(`${clientDir}/app`) && id !== `${clientDir}/app/index.js`) ||
    (isEagerChunk(id, getModuleInfo) &&
      /@vue\/(runtime|shared|reactivity)/.test(id))
  ) {
    return 'framework'
  }

  if (
    (id.startsWith(`${clientDir}/theme-default`) ||
      !excludedModules.some((i) => id.includes(i))) &&
    staticImportedByEntry(id, getModuleInfo, cacheTheme, themeEntryRE)
  ) {
    return 'theme'
  }
}

/**
 * Check if a module is statically imported by at least one entry.
 */
function isEagerChunk(id: string, getModuleInfo: Rolldown.GetModuleInfo) {
  if (
    id.includes('node_modules') &&
    !CSS_LANGS_RE.test(id) &&
    staticImportedByEntry(id, getModuleInfo, cache)
  ) {
    return true
  }
}

function staticImportedByEntry(
  id: string,
  getModuleInfo: Rolldown.GetModuleInfo,
  cache: Map<string, boolean>,
  entryRE: RegExp | null = null,
  importStack: string[] = []
): boolean {
  if (cache.has(id)) {
    return !!cache.get(id)
  }
  if (importStack.includes(id)) {
    // circular deps!
    cache.set(id, false)
    return false
  }
  const mod = getModuleInfo(id)
  if (!mod) {
    cache.set(id, false)
    return false
  }

  if (entryRE ? entryRE.test(id) : mod.isEntry) {
    cache.set(id, true)
    return true
  }
  const someImporterIs = mod.importers.some((importer: string) =>
    staticImportedByEntry(
      importer,
      getModuleInfo,
      cache,
      entryRE,
      importStack.concat(id)
    )
  )
  cache.set(id, someImporterIs)
  return someImporterIs
}
