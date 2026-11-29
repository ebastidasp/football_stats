import { ConfigProvider, theme as antdTheme } from 'antd'
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { ThemeContext, type Theme } from './theme-context'

const storageKey = 'football-stats.theme'
const preference = '(prefers-color-scheme: dark)'

function getSystemTheme(): Theme {
  if (window.matchMedia && window.matchMedia(preference).matches) {
    return 'dark'
  }

  return 'light'
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [savedTheme, setSavedTheme] = useState<Theme | null>(() => {
    try {
      const stored = localStorage.getItem(storageKey)
      return stored === 'light' || stored === 'dark' ? stored : null
    } catch {
      return null
    }
  })
  const [systemTheme, setSystemTheme] = useState(getSystemTheme)
  const theme = savedTheme ?? systemTheme
  const dark = theme === 'dark'

  useEffect(() => {
    if (!window.matchMedia) return
    const media = window.matchMedia(preference)
    const listener = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? 'dark' : 'light')
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }, [])

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.classList.toggle('light', !dark)
    document.body.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101a15' : '#f6f8f4')
  }, [theme, dark])

  function setTheme(next: Theme) {
    setSavedTheme(next)
    try {
      localStorage.setItem(storageKey, next)
    } catch {
      // The theme still works for this page when storage is unavailable.
    }
  }

  function toggleTheme() {
    setTheme(dark ? 'light' : 'dark')
  }

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      <ConfigProvider theme={{
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: dark ? '#6be4a2' : '#147849',
          colorPrimaryText: dark ? '#6be4a2' : '#147849',
          colorTextLightSolid: dark ? '#0a2015' : '#fff',
          borderRadius: 10,
          fontFamily: 'system-ui, sans-serif',
        },
      }}>{children}</ConfigProvider>
    </ThemeContext.Provider>
  )
}
