import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'antd/dist/reset.css'
import './index.css'
import App from './App.tsx'
import { ThemeProvider } from './contexts/ThemeContext'
import { useMockApi } from './config/env'

const root = createRoot(document.getElementById('root')!)

async function bootstrap() {
  if (import.meta.env.DEV && useMockApi) {
    const { worker } = await import('./mocks/browser')
    await worker.start({ onUnhandledFrame: 'bypass', serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` } })
  }
  root.render(
    <StrictMode>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </StrictMode>,
  )
}

void bootstrap().catch((error: unknown) => {
  console.error('Football Stats startup failed', error)
  root.render(<main className="status" role="alert">Football Stats couldn’t start. Check your development API configuration and reload.</main>)
})
