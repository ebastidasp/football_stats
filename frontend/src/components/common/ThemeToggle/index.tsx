import BrightnessAuto from '@mui/icons-material/BrightnessAuto'
import DarkMode from '@mui/icons-material/DarkModeOutlined'
import LightMode from '@mui/icons-material/LightModeOutlined'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Tooltip from '@mui/material/Tooltip'
import { useTheme } from '../../../hooks/useTheme'

export default function ThemeToggle() {
  const { theme, savedTheme, setTheme, toggleTheme } = useTheme()
  const dark = theme === 'dark'

  return (
    <Stack direction="row" sx={{ alignItems: 'center' }} role="group" aria-label="Theme">
      <Button size="small" variant="text" startIcon={dark ? <LightMode /> : <DarkMode />}
        aria-label={`Switch to ${dark ? 'light' : 'dark'} mode`} onClick={toggleTheme}>
        {dark ? 'Light' : 'Dark'}
      </Button>
      <Tooltip title="Use system theme">
        <IconButton size="small" aria-label="Use system theme" aria-pressed={savedTheme === null} onClick={() => setTheme(null)}
          color={savedTheme === null ? 'primary' : 'default'}><BrightnessAuto fontSize="small" /></IconButton>
      </Tooltip>
    </Stack>
  )
}
