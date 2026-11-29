import { createContext } from 'react'

export type ToastSeverity = 'success' | 'error'
export const ToastContext = createContext<Record<ToastSeverity, (text: string) => void> | null>(null)
