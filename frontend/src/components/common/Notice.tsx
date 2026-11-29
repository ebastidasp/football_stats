import Alert, { type AlertColor } from '@mui/material/Alert'
import AlertTitle from '@mui/material/AlertTitle'
import type { ReactNode } from 'react'

export function Notice({ severity, title, children }: { severity: AlertColor; title: ReactNode; children?: ReactNode }) {
  return <Alert severity={severity} role={severity === 'info' ? 'note' : 'alert'} sx={{ my: 1, overflowWrap: 'anywhere' }}>
    {children ? <><AlertTitle>{title}</AlertTitle>{children}</> : title}
  </Alert>
}
