import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter } from 'react-router-dom'
import { App as AntApp } from 'antd'
import { AuthProvider } from './contexts/AuthContext'
import { AppRoutes } from './router/AppRoutes'

const queryClient = new QueryClient()

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AntApp component={false} message={{ duration: 5 }}>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </AntApp>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
