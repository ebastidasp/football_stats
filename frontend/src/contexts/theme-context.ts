import { createContext } from 'react'

export type Theme = 'light' | 'dark'

export interface ThemeContextType {
  theme: Theme
  savedTheme: Theme | null
  toggleTheme: () => void
  setTheme: (theme: Theme | null) => void
}

export const ThemeContext = createContext<ThemeContextType | undefined>(undefined)
