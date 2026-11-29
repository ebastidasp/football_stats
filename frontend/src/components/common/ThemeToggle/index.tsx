import { MoonOutlined, SunOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import { useTheme } from '../../../hooks/useTheme'

export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme()
  const dark = theme === 'dark'

  return (
    <Button
      type="text"
      icon={dark ? <SunOutlined aria-hidden="true" /> : <MoonOutlined aria-hidden="true" />}
      aria-label={`Switch to ${dark ? 'light' : 'dark'} mode`}
      onClick={toggleTheme}
    >
      {dark ? 'Light' : 'Dark'}
    </Button>
  )
}
