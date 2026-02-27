import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import * as Sentry from '@sentry/react'
import './index.css'
import App from './App.jsx'

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN || '',
  environment: import.meta.env.MODE,          // 'production' | 'development'
  enabled: !!import.meta.env.VITE_SENTRY_DSN, // disabled when DSN not set
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({
      // Capture 10% of sessions, 100% on error
      sessionSampleRate: 0.1,
      errorSampleRate: 1.0,
    }),
  ],
  tracesSampleRate: 0.2, // 20% of transactions for performance monitoring
})

function ErrorFallback() {
  return (
    <div style={{ padding: '2rem', textAlign: 'center', color: '#ef4444' }}>
      <h2>Something went wrong.</h2>
      <p>The error has been reported. Please refresh the page.</p>
      <button onClick={() => window.location.reload()}>Reload</button>
    </div>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Sentry.ErrorBoundary fallback={<ErrorFallback />} showDialog>
      <App />
    </Sentry.ErrorBoundary>
  </StrictMode>,
)
