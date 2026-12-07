import { defineConfig, type DefaultTheme } from 'vitepress'

const nav: DefaultTheme.Config['nav'] = [
  {
    text: 'Home',
    link: '/'
  },
  {
    text: 'API Reference',
    items: [
      {
        text: 'Example',
        link: '/home.html'
      },
      {
        component: 'ApiPreference',
        props: {
          options: ['JavaScript', 'TypeScript', 'Flow'],
          defaultOption: 'TypeScript'
        }
      },
      {
        component: 'ApiPreference',
        props: {
          options: ['Options', 'Composition'],
          defaultOption: 'Composition'
        }
      }
    ]
  },
  {
    component: 'NavVersion',
    props: {
      versions: [
        {
          text: 'v1.x',
          link: '/'
        },
        {
          text: 'v0.x',
          link: '/v0.x/'
        }
      ]
    }
  },
  {
    text: 'Nested',
    items: [
      {
        text: 'Level 1 - 1',
        items: [
          {
            text: 'Level 2 - 1',
            link: '/nested/level1-1/level2-1'
          }
        ]
      },
      {
        text: 'Level 1 - 2',
        items: [
          {
            text: 'Level 2 - 2',
            link: '/nested/level1-2/level2-2'
          }
        ]
      }
    ]
  },
  {
    text: 'Active Match',
    link: '/markdown-extensions/',
    activeMatch: '^/home'
  }
]

const sidebar: DefaultTheme.Config['sidebar'] = {
  '/': [
    {
      text: 'Frontmatter',
      collapsed: false,
      items: [
        {
          text: 'Multiple Levels Outline',
          link: '/frontmatter/multiple-levels-outline'
        }
      ]
    },
    {
      text: '& &#60;Text Literals &> <code>code</code>',
      items: [
        {
          text: '& &#60;Test Page &> <code>code</code>',
          link: '/text-literals/'
        }
      ]
    },
    {
      text: 'Data Loading',
      items: [
        {
          text: 'Test Page',
          link: '/data-loading/data'
        }
      ]
    },
    {
      text: 'Multi Sidebar Test',
      items: [
        {
          text: 'Test Page',
          link: '/multi-sidebar/'
        }
      ]
    },
    {
      text: 'Dynamic Routes',
      items: [
        {
          text: 'Foo',
          link: '/dynamic-routes/foo'
        },
        {
          text: 'Bar',
          link: '/dynamic-routes/bar'
        }
      ]
    },
    {
      text: 'Markdown Extensions',
      items: [
        {
          text: 'Test Page',
          link: '/markdown-extensions/'
        },
        {
          text: 'Foo',
          link: '/markdown-extensions/foo'
        }
      ]
    },
    {
      text: 'Team & Sponsors',
      items: [
        {
          text: 'Doc Layout',
          link: '/team-and-sponsors/doc'
        },
        {
          text: 'Page Layout',
          link: '/team-and-sponsors/page'
        },
        {
          text: 'Home Layout',
          link: '/team-and-sponsors/home'
        },
        {
          text: 'Home Layout (raw markdown)',
          link: '/team-and-sponsors/home-no-markdown-styles'
        }
      ]
    },
    {
      text: 'Sidebar Hash',
      items: [
        {
          text: 'Overview',
          link: '/sidebar-hash/'
        },
        {
          text: 'Section One',
          link: '/sidebar-hash/#section-one'
        },
        {
          text: 'Section Two',
          link: '/sidebar-hash/#section-two'
        }
      ]
    }
  ],
  '/multi-sidebar/': [
    {
      text: 'Multi Sidebar',
      items: [
        {
          text: 'Test Page',
          link: '/multi-sidebar/'
        },
        {
          text: 'Back',
          link: '/'
        }
      ]
    }
  ],
  '/deep-sidebar/': [
    { text: 'Deep Sidebar', link: '/deep-sidebar/' },
    Array.from(
      { length: 8 },
      (_, index) => index
    ).reduceRight<DefaultTheme.SidebarItem>(
      (item, index) => ({ text: `Group ${index}`, items: [item] }),
      { text: 'Nested Page', link: '/deep-sidebar/nested' }
    )
  ]
}

export default defineConfig({
  title: 'Example',
  description: 'An example app using VitePress.',
  srcExclude: ['**/parts/**'],
  markdown: {
    image: { lazyLoad: true }
  },
  // exercises force-inclusion of icons SSR never renders
  icons: { include: ['lucide:egg'] },
  themeConfig: {
    externalLinkIcon: true,
    nav,
    sidebar,
    socialLinks: [
      {
        icon: 'github',
        link: '/home',
        ariaLabel: 'Home social link',
        target: '_self'
      },
      {
        icon: 'lucide:heart',
        link: '/home',
        ariaLabel: 'Heart social link'
      }
    ],
    search: {
      provider: 'local',
      options: {
        miniSearch: {
          options: {
            tokenize: (text) =>
              text.split(/[\n\r\p{Z}\p{Terminal_Punctuation}]+/u)
          }
        },
        async _render(src, env, md) {
          const html = await md.renderAsync(src, env)
          if (env.frontmatter?.search === false) return ''
          if (env.relativePath.startsWith('local-search/excluded')) return ''
          return html
        }
      }
    }
  },
  vite: {
    server: {
      watch: {
        usePolling: true,
        interval: 100
      }
    }
  }
})
