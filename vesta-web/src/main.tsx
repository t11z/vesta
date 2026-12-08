import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Deep Field first: its tokens (colours, fonts, corners) and the ts-* classes.
// The bridge then resolves the console's own token names against it, so the
// order below is load-bearing.
import '@t11z/deepfield/tokens.css'
import '@t11z/deepfield/bundle.css'
import './styles/tokens/bridge.css'
import './styles/tokens/effects.css'
import './styles/tokens/motion.css'
import './styles/tokens/base.css'
import './styles/global.css'

import App from './App'

const container = document.getElementById('root')
if (!container) throw new Error('#root element not found')

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
