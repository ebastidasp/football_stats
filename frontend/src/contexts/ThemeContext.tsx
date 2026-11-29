import CssBaseline from '@mui/material/CssBaseline'
import { ThemeProvider as MuiThemeProvider } from '@mui/material/styles'
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { themes } from '../config/theme'
import { ThemeContext, type Theme } from './theme-context'

const storageKey = 'football-stats.theme'
const darkPreference = '(prefers-color-scheme: dark)'

function getSystemTheme(): Theme {
  if (window.matchMedia && window.matchMedia(darkPreference).matches) {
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
    const media = window.matchMedia(darkPreference)
    const listener = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? 'dark' : 'light')
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }, [])

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.classList.toggle('light', !dark)
    document.body.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themes[theme].palette.background.default)
  }, [theme, dark])

  function setTheme(next: Theme | null) {
    setSavedTheme(next)
    try {
      if (next === null) localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, next)
    } catch {
      // The theme still works for this page when storage is unavailable.
    }
  }

  function toggleTheme() {
    setTheme(dark ? 'light' : 'dark')
  }

  return (
    <ThemeContext.Provider value={{ theme, savedTheme, setTheme, toggleTheme }}>
      <MuiThemeProvider theme={themes[theme]}>
        <CssBaseline />
        {children}
      </MuiThemeProvider>
    </ThemeContext.Provider>
  )
}
