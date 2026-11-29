import fs from 'node:fs'
import path from 'node:path'

import { createDebug } from 'obug'
import c from 'picocolors'
import {
  createLogger,
  loadConfigFromFile,
  mergeConfig as mergeViteConfig,
  normalizePath,
  type ConfigEnv,
  type UserConfig as ViteUserConfig
} from 'vite'

import { DEFAULT_THEME_PATH } from './alias'
import type { DefaultTheme } from './defaultTheme'
import type { MarkdownOptions } from './markdown/markdown'
import { resolvePages } from './plugins/dynamicRoutesPlugin'
import {
  APPEARANCE_KEY,
  EXTERNAL_URL_RE,
  VP_SOURCE_KEY,
  isObject,
  isRelativeBase,
  slash,
  type AdditionalConfig,
  type Awaitable,
  type DeepPartial,
  type HeadConfig,
  type SiteData
} from './shared'
import type { RawConfigExports, SiteConfig, UserConfig } from './siteConfig'
import { glob } from './utils/glob'

export { resolvePages } from './plugins/dynamicRoutesPlugin'
export { resolveSiteDataByRoute } from './shared'
export * from './siteConfig'

const debug = createDebug('vitepress:config')

const supportedConfigExtensions = ['js', 'ts', 'mjs', 'mts']
const additionalConfigRE = /(?:^|\/|\\)config\.m?[jt]s$/
const additionalConfigGlob = `**/config.{js,mjs,ts,mts}`

const resolve = (root: string, file: string) =>
  normalizePath(path.resolve(root, `.vitepress`, file))

export function normalizeSiteBase(base?: string): string {
  let normalized = base ? base.replace(/([^/])$/, '$1/') : '/'
  if (normalized.startsWith('.') && !isRelativeBase(normalized)) {
    throw new Error(
      `a relative base must be exactly './' (got: ${base}) — pages always ` +
        `reference the site root relative to their own depth`
    )
  }
  if (
    !isRelativeBase(normalized) &&
    !EXTERNAL_URL_RE.test(normalized) &&
    !normalized.startsWith('/')
  ) {
    normalized = '/' + normalized
  }
  return normalized
}

export function normalizeAssetsBase(assetsBase: string): string {
  const normalized = assetsBase.replace(/([^/])$/, '$1/')
  if (!EXTERNAL_URL_RE.test(normalized) && !normalized.startsWith('/')) {
    throw new Error(
      `assetsBase must be an absolute URL, a protocol-relative URL, or a ` +
        `root-absolute path (got: ${assetsBase})`
    )
  }
  return normalized
}

export type { ConfigEnv }
export type UserConfigFn<ThemeConfig> = (
  env: ConfigEnv
) => Awaitable<UserConfig<ThemeConfig>>
export type UserConfigExport<ThemeConfig> =
  Awaitable<UserConfig<ThemeConfig>> | UserConfigFn<ThemeConfig>

/**
 * Type config helper
 */
export function defineConfig<ThemeConfig = DefaultTheme.Config>(
  config: UserConfig<NoInfer<ThemeConfig>>
) {
  return config
}

export type AdditionalConfigFn<ThemeConfig> = (
  env: ConfigEnv
) => Awaitable<AdditionalConfig<ThemeConfig>>
export type AdditionalConfigExport<ThemeConfig> =
  Awaitable<AdditionalConfig<ThemeConfig>> | AdditionalConfigFn<ThemeConfig>

/**
 *  Type config helper for additional/locale-specific config
 */
export function defineAdditionalConfig<ThemeConfig = DefaultTheme.Config>(
  config: AdditionalConfig<NoInfer<ThemeConfig>>
) {
  return config
}

/**
 * Type config helper for custom theme config
 *
 * @deprecated use `defineConfig` instead
 */
export function defineConfigWithTheme<ThemeConfig>(
  config: UserConfig<ThemeConfig>
) {
  return config
}

/**
 * Type config helper for theme-provided default themeConfig values.
 *
 * A theme can ship a `.vitepress/theme/config.[ext]` file next to its
 * theme entry declaring defaults for `themeConfig` (similar to Hexo's
 * `theme_config`). VitePress deep-merges it under the site config, so
 * sites only declare the fields they want to override.
 */
export function defineThemeConfig<ThemeConfig = DefaultTheme.Config>(config: {
  themeConfig?: DeepPartial<NoInfer<ThemeConfig>>
}) {
  return config
}

/**
 * Deep-merges two themeConfig layers. Objects merge recursively;
 * arrays and other values from the overriding layer replace the base
 * values wholesale. This differs from `mergeConfig`, which concatenates
 * arrays — themeConfig defaults should be fully overridable per key.
 */
export function mergeThemeConfig<T extends Record<string, any>>(
  themeDefaults: T | undefined,
  siteConfig: T | undefined
): T {
  if (!themeDefaults) return siteConfig as T
  if (!siteConfig) return themeDefaults

  const merged: Record<string, any> = { ...themeDefaults }
  for (const key of Object.keys(siteConfig)) {
    const base = merged[key]
    const override = siteConfig[key]
    if (override === undefined) continue
    merged[key] =
      isObject(base) && isObject(override)
        ? mergeThemeConfig(base, override)
        : override
  }
  return merged as T
}

/**
 * Loads the theme config file (`.vitepress/theme/config.[ext]`) that
 * ships default `themeConfig` values for the active theme. Returns
 * `undefined` when the theme does not provide one.
 */
async function loadThemeConfig(
  root: string,
  command: 'serve' | 'build',
  mode: string
): Promise<{ themeConfig?: Record<string, any>; deps: string[] } | undefined> {
  const configPath = supportedConfigExtensions
    .flatMap((ext) => [
      resolve(root, `theme/config/index.${ext}`),
      resolve(root, `theme/config.${ext}`)
    ])
    .find((p) => fs.existsSync(p))

  if (!configPath) {
    debug(`no theme config file found.`)
    return undefined
  }

  const configExports = await loadConfigFromFile(
    { command, mode },
    configPath,
    root
  )
  if (!configExports) {
    debug(`failed to load theme config at ${c.yellow(configPath)}`)
    return undefined
  }

  debug(`loaded theme config at ${c.yellow(configPath)}`)
  return {
    themeConfig: (configExports.config as any)?.themeConfig,
    // track the file itself (the nested `config/index` form is not
    // caught by the additionalConfig restart check) and its imports
    deps: [
      normalizePath(configPath),
      ...configExports.dependencies.map((file) =>
        normalizePath(path.resolve(file))
      )
    ]
  }
}

export async function resolveConfig(
  root: string = process.cwd(),
  command: 'serve' | 'build' = 'serve',
  mode = 'development'
): Promise<SiteConfig> {
  // normalize root into absolute path
  root = normalizePath(path.resolve(root))

  const [userConfig, configPath, configDeps] = await resolveUserConfig(
    root,
    command,
    mode
  )

  const logger =
    userConfig.vite?.customLogger ??
    createLogger(userConfig.vite?.logLevel, {
      prefix: '[vitepress]',
      allowClearScreen: userConfig.vite?.clearScreen
    })
  const site = await resolveSiteData(root, userConfig)
  const srcDir = normalizePath(path.resolve(root, userConfig.srcDir || '.'))
  const assetsDir = userConfig.assetsDir
    ? slash(userConfig.assetsDir).replace(/^\.?\/|\/$/g, '')
    : 'assets'
  const outDir = userConfig.outDir
    ? normalizePath(path.resolve(root, userConfig.outDir))
    : resolve(root, 'dist')
  const cacheDir = userConfig.cacheDir
    ? normalizePath(path.resolve(root, userConfig.cacheDir))
    : resolve(root, 'cache')

  const resolvedAssetsDir = normalizePath(path.resolve(outDir, assetsDir))
  if (!resolvedAssetsDir.startsWith(outDir)) {
    throw new Error(
      [
        `assetsDir cannot be set to a location outside of the outDir.`,
        `outDir: ${outDir}`,
        `assetsDir: ${assetsDir}`,
        `resolved: ${resolvedAssetsDir}`
      ].join('\n  ')
    )
  }

  // resolve theme path
  const userThemeDir = resolve(root, 'theme')
  const themeDir = fs.existsSync(userThemeDir)
    ? userThemeDir
    : DEFAULT_THEME_PATH

  // mirrors vite's publicDir resolution
  // re-synced with the resolved vite config in the plugin's configResolved hook
  const vitePublicDir = userConfig.vite?.publicDir
  const publicDir =
    vitePublicDir === false || vitePublicDir === ''
      ? ''
      : normalizePath(path.resolve(srcDir, vitePublicDir || 'public'))

  const assetsBase = userConfig.assetsBase
    ? normalizeAssetsBase(userConfig.assetsBase)
    : undefined

  const assetsShards = userConfig.assetsShards
  if (
    assetsShards !== undefined &&
    (!Number.isInteger(assetsShards) || assetsShards < 2)
  ) {
    throw new Error(
      `assetsShards must be an integer greater than 1 (got: ${assetsShards})`
    )
  }

  if (isRelativeBase(site.base) && site.cleanUrls && command === 'build') {
    logger.warn(
      c.yellow(
        `cleanUrls with a relative base needs server-side rewrites and breaks ` +
          `file:// browsing — links won't end in .html. Consider disabling ` +
          `cleanUrls for relocatable builds.`
      )
    )
  }

  const config: Omit<SiteConfig, 'pages' | 'dynamicRoutes' | 'rewrites'> = {
    root,
    srcDir,
    publicDir,
    assetsDir,
    assetsBase,
    assetsShards,
    site,
    themeDir,
    configPath,
    configDeps,
    outDir,
    cacheDir,
    logger,
    tempDir: resolve(root, '.temp'),
    markdown: userConfig.markdown,
    lastUpdated:
      userConfig.lastUpdated ?? !!userConfig.themeConfig?.lastUpdated,
    vue: userConfig.vue,
    vite: userConfig.vite,
    shouldPreload: userConfig.shouldPreload,
    mpa: !!userConfig.mpa,
    ignoreDeadLinks: userConfig.ignoreDeadLinks,
    cleanUrls: !!userConfig.cleanUrls,
    useWebFonts:
      userConfig.useWebFonts ??
      typeof process.versions.webcontainer === 'string',
    postRender: userConfig.postRender,
    buildEnd: userConfig.buildEnd,
    transformHead: userConfig.transformHead,
    transformHtml: userConfig.transformHtml,
    transformPageData: userConfig.transformPageData,
    userConfig,
    sitemap: userConfig.sitemap,
    icons: userConfig.icons,
    buildConcurrency: userConfig.buildConcurrency ?? 64
  }

  // to be shared with content loaders
  // @ts-ignore
  global.VITEPRESS_CONFIG = config

  // resolve pages after setting global, so that path loaders can access it
  await resolvePages(config, true)

  return config as SiteConfig
}

export function isAdditionalConfigFile(path: string) {
  return additionalConfigRE.test(path)
}

async function gatherAdditionalConfig(
  root: string,
  command: 'serve' | 'build',
  mode: string,
  srcDir: string = '.',
  srcExclude: string[] = []
) {
  //

  const candidates = await glob([additionalConfigGlob], {
    cwd: path.resolve(root, srcDir),
    ignore: srcExclude
  })

  const deps: string[][] = []

  const exports = await Promise.all(
    candidates.map(async (file) => {
      const id = normalizePath(`/${path.dirname(file)}/`)

      const configExports = await loadConfigFromFile(
        { command, mode },
        normalizePath(path.resolve(root, srcDir, file)),
        root
      ).catch(console.error) // Skip additionalConfig file if it fails to load

      if (!configExports) {
        debug(`Failed to load additional config from ${file}`)
        return
      }

      deps.push(
        configExports.dependencies.map((file) =>
          normalizePath(path.resolve(file))
        )
      )

      if (mode === 'development') {
        ;(configExports.config as any)[VP_SOURCE_KEY] = '/' + slash(file)
      }

      return [id, configExports.config as AdditionalConfig] as const
    })
  )

  return [Object.fromEntries(exports.filter((e) => e != null)), deps] as const
}

export async function resolveUserConfig(
  root: string,
  command: 'serve' | 'build',
  mode: string
): Promise<[UserConfig, configPath: string | undefined, configDeps: string[]]> {
  // load user config
  const configPath = supportedConfigExtensions
    .flatMap((ext) => [
      resolve(root, `config/index.${ext}`),
      resolve(root, `config.${ext}`)
    ])
    .find((p) => fs.existsSync(p))

  let userConfig: RawConfigExports = {}
  let configDeps: string[] = []
  if (!configPath) {
    debug(`no config file found.`)
  } else {
    const configExports = await loadConfigFromFile(
      { command, mode },
      configPath,
      root
    )
    if (configExports) {
      userConfig = configExports.config
      configDeps = configExports.dependencies.map((file) =>
        normalizePath(path.resolve(file))
      )
    }
    debug(`loaded config at ${c.yellow(configPath)}`)
  }

  // Auto-generate additional config if user leaves it unspecified
  if (userConfig.additionalConfig === undefined) {
    const [additionalConfig, additionalDeps] = await gatherAdditionalConfig(
      root,
      command,
      mode,
      userConfig.srcDir,
      userConfig.srcExclude
    )
    userConfig.additionalConfig = additionalConfig
    configDeps = configDeps.concat(...additionalDeps)
  }

  // Load the active theme's default themeConfig (if the theme ships a
  // config file next to its theme entry). It forms the bottom-most
  // config layer: the extends chain and the site config override it.
  const themeDefaults = await loadThemeConfig(root, command, mode)
  if (themeDefaults) {
    configDeps = configDeps.concat(themeDefaults.deps)
  }

  const resolvedConfig = await resolveConfigExtends(userConfig)

  if (themeDefaults?.themeConfig) {
    resolvedConfig.themeConfig = mergeThemeConfig(
      themeDefaults.themeConfig,
      resolvedConfig.themeConfig
    )
  }

  return [resolvedConfig, configPath, configDeps]
}

async function resolveConfigExtends(
  config: RawConfigExports
): Promise<UserConfig> {
  const resolved = await (typeof config === 'function' ? config() : config)
  if (resolved.extends) {
    const base = await resolveConfigExtends(resolved.extends)
    return mergeConfig(base, resolved)
  }
  return resolved
}

export function mergeConfig<A extends object, B extends object>(
  a: A,
  b: B,
  isRoot = true
): A & B {
  const merged: Record<string, any> = { ...a }
  for (const key in b) {
    const value = b[key]
    if (value == null) {
      continue
    }
    const existing = merged[key]
    if (Array.isArray(existing) && Array.isArray(value)) {
      merged[key] = [...existing, ...value]
      continue
    }
    if (isObject(existing) && isObject(value)) {
      if (isRoot && key === 'vite') {
        merged[key] = mergeViteConfig(
          existing as ViteUserConfig,
          value as ViteUserConfig
        )
      } else if (isRoot && key === 'markdown') {
        merged[key] = mergeMarkdownConfig(existing, value as MarkdownOptions)
      } else {
        merged[key] = mergeConfig(existing, value, false)
      }
      continue
    }
    merged[key] = value
  }
  return merged as A & B
}

function mergeMarkdownConfig(a: MarkdownOptions, b: MarkdownOptions) {
  const merged = mergeConfig(a, b, false)
  merged.preConfig = mergeMarkdownHooks(a.preConfig, b.preConfig)
  merged.config = mergeMarkdownHooks(a.config, b.config)
  return merged
}

function mergeMarkdownHooks(
  base: MarkdownOptions['config'],
  extended: MarkdownOptions['config']
): MarkdownOptions['config'] {
  if (!base || !extended) {
    return base ?? extended
  }
  return async (md) => {
    await base(md)
    await extended(md)
  }
}

export async function resolveSiteData(
  root: string,
  userConfig?: UserConfig,
  command: 'serve' | 'build' = 'serve',
  mode = 'development'
): Promise<SiteData> {
  userConfig = userConfig || (await resolveUserConfig(root, command, mode))[0]

  return {
    lang: userConfig.lang || 'en-US',
    dir: userConfig.dir || 'ltr',
    title: userConfig.title || 'VitePress',
    titleTemplate: userConfig.titleTemplate,
    description: userConfig.description || 'A VitePress site',
    base: normalizeSiteBase(userConfig.base),
    head: resolveSiteDataHead(userConfig),
    router: {
      prefetchLinks: userConfig.router?.prefetchLinks ?? true
    },
    appearance: userConfig.appearance ?? true,
    themeConfig: userConfig.themeConfig || {},
    locales: userConfig.locales || {},
    cleanUrls: !!userConfig.cleanUrls,
    contentProps: userConfig.contentProps,
    additionalConfig: userConfig.additionalConfig
  }
}

function resolveSiteDataHead(userConfig?: UserConfig): HeadConfig[] {
  const head = userConfig?.head ?? []
  if (userConfig?.mpa) return head

  // add inline script to apply dark mode, if user enables the feature.
  // this is required to prevent "flash" on initial page load.
  if (userConfig?.appearance ?? true) {
    // if appearance mode set to light or dark, default to the defined mode
    // in case the user didn't specify a preference - otherwise, default to auto
    const fallbackPreference =
      typeof userConfig?.appearance === 'string'
        ? userConfig?.appearance
        : typeof userConfig?.appearance === 'object'
          ? (userConfig.appearance.initialValue ?? 'auto')
          : 'auto'

    head.push([
      'script',
      { id: 'check-dark-mode' },
      fallbackPreference === 'force-dark'
        ? `document.documentElement.classList.add('dark')`
        : fallbackPreference === 'force-auto'
          ? `;(() => {
               if (window.matchMedia('(prefers-color-scheme: dark)').matches)
                 document.documentElement.classList.add('dark')
             })()`
          : `;(() => {
               const preference = localStorage.getItem('${APPEARANCE_KEY}') || '${fallbackPreference}'
               const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
               if (!preference || preference === 'auto' ? prefersDark : preference === 'dark')
                 document.documentElement.classList.add('dark')
             })()`
    ])
  }

  head.push([
    'script',
    { id: 'check-mac-os' },
    `document.documentElement.classList.toggle('mac', /Mac|iPhone|iPod|iPad/i.test(navigator.platform))`
  ])

  return head
}
