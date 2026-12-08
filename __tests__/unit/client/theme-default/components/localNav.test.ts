import { renderToString } from 'vue/server-renderer'
import { h } from 'vue'

import VPLocalNav from 'client/theme-default/components/VPLocalNav.vue'

const state = vi.hoisted(() => ({
  y: 0,
  isHome: false,
  hasSidebar: false,
  hasLocalNav: false
}))

vi.mock('@vueuse/core', async () => {
  const { computed } = await import('vue')
  return { useWindowScroll: () => ({ y: computed(() => state.y) }) }
})

vi.mock('client/theme-default/composables/data', async () => {
  const { ref } = await import('vue')
  return { useData: () => ({ theme: ref({}) }) }
})

vi.mock('client/theme-default/composables/layout', async () => {
  const { computed, ref } = await import('vue')
  return {
    useLayout: () => ({
      isHome: computed(() => state.isHome),
      hasSidebar: computed(() => state.hasSidebar),
      hasLocalNav: computed(() => state.hasLocalNav),
      headers: ref([])
    })
  }
})

vi.mock(
  'client/theme-default/components/VPLocalNavOutlineDropdown.vue',
  () => ({
    default: { render: () => null }
  })
)

describe('local nav visibility before navbar height is measured', () => {
  beforeEach(() => {
    Object.assign(state, {
      y: 0,
      isHome: false,
      hasSidebar: false,
      hasLocalNav: false
    })
  })

  test.each([0, -1])('hides return-to-top at scroll position %s', async (y) => {
    state.y = y
    expect(await renderToString(h(VPLocalNav, { open: false }))).not.toContain(
      'class="VPLocalNav'
    )
  })

  test('shows return-to-top after scrolling', async () => {
    state.y = 1
    expect(await renderToString(h(VPLocalNav, { open: false }))).toContain(
      'class="VPLocalNav'
    )
  })

  test.each(['hasSidebar', 'hasLocalNav'] as const)(
    'keeps %s visible at the top',
    async (key) => {
      state[key] = true
      expect(await renderToString(h(VPLocalNav, { open: false }))).toContain(
        'class="VPLocalNav'
      )
    }
  )

  test('hides local nav on home pages', async () => {
    Object.assign(state, {
      isHome: true,
      y: 100,
      hasSidebar: true,
      hasLocalNav: true
    })
    expect(await renderToString(h(VPLocalNav, { open: false }))).not.toContain(
      'class="VPLocalNav'
    )
  })
})
