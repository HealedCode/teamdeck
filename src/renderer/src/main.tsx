import './assets/main.css'
import './assets/styles/index.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

// macOS keeps its window buttons on the left, Windows on the right; the layout makes room for them.
document.body.classList.add(`platform-${window.api.platform}`)

// A file dropped outside the composer would replace the app page with that file.
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => e.preventDefault())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
