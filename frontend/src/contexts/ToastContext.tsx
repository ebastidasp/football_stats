import Alert from '@mui/material/Alert'
import Snackbar from '@mui/material/Snackbar'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ToastContext, type ToastSeverity } from './toast-context'

export function ToastProvider({ children, duration }: { children: ReactNode; duration: number }) {
  const id = useRef(0)
  const [toast, setToast] = useState<{ id: number; severity: ToastSeverity; text: string }>()
  const message = useMemo(() => {
    const show = (severity: ToastSeverity) => (text: string) => setToast({ id: ++id.current, severity, text })
    return { success: show('success'), error: show('error') }
  }, [])

  return <ToastContext.Provider value={message}>
    {children}
    {toast && <Snackbar key={toast.id} open autoHideDuration={duration} disableWindowBlurListener sx={{ pointerEvents: 'none' }}
      anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      onClose={(_, reason) => {
        if (reason !== 'clickaway') setToast((current) => current?.id === toast.id ? undefined : current)
      }}>
      <Alert severity={toast.severity} variant="filled" role={toast.severity === 'error' ? 'alert' : 'status'} sx={{ overflowWrap: 'anywhere', minWidth: 0 }}
        data-testid={`toast-${toast.severity}`}>{toast.text}</Alert>
    </Snackbar>}
  </ToastContext.Provider>
}
