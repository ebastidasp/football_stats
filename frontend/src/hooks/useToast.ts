import { useContext } from 'react'
import { ToastContext } from '../contexts/toast-context'

export function useToast() {
  const message = useContext(ToastContext)
  if (!message) throw new Error('useToast must be used within ToastProvider')
  return message
}
