import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'

import './index.css'

import { ThemeProvider } from './components/theme/theme-provider'
import { queryClient } from './lib/query-client'
import { captureClientException, initPostHog } from './lib/posthog'
import { router } from "./routes/index"

initPostHog()

createRoot(document.getElementById('root')!, {
  onUncaughtError(error, errorInfo) {
    captureClientException(error, {
      componentStack: errorInfo.componentStack,
      source: 'react.uncaught',
    })
  },
}).render(
  <StrictMode>
    <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)
