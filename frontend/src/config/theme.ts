import { createTheme } from '@mui/material/styles'
import type { Theme } from '../contexts/theme-context'

function buildTheme(mode: Theme) {
  const dark = mode === 'dark'
  return createTheme({
    palette: {
      mode,
      primary: { main: dark ? '#8aefae' : '#147449', contrastText: dark ? '#102619' : '#fff' },
      background: { default: dark ? '#101a15' : '#f6f8f4', paper: dark ? '#17241c' : '#fff' },
      text: { primary: dark ? '#edf6ed' : '#14261d', secondary: dark ? '#adc1b1' : '#506457' },
      divider: dark ? '#314439' : '#dce5dc',
    },
    typography: { fontFamily: 'system-ui, sans-serif', button: { textTransform: 'none', fontWeight: 650 } },
    shape: { borderRadius: 10 },
    breakpoints: { values: { xs: 0, sm: 600, md: 900, lg: 992, xl: 1536 } },
    components: {
      MuiButton: { defaultProps: { variant: 'outlined', disableElevation: true } },
      MuiButtonBase: { styleOverrides: { root: { '&.Mui-focusVisible': { outline: '2px solid var(--accent)', outlineOffset: 2 } } } },
      MuiCssBaseline: {
        styleOverrides: (theme) => ({
          ':root': {
            '--bg': theme.palette.background.default,
            '--panel': theme.palette.background.paper,
            '--ink': theme.palette.text.primary,
            '--muted': theme.palette.text.secondary,
            '--line': theme.palette.divider,
            '--accent': theme.palette.primary.main,
            '--pitch': '#09271d',
            '--mint': '#a5f3bc',
          },
        }),
      },
    },
  })
}

export const themes = { light: buildTheme('light'), dark: buildTheme('dark') }
