import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { HorizontalScrollControls } from './HorizontalScrollControls'
import { SolarProvider } from './ui-kit/icons'
import { initSpringSliders } from './spring-motion'
import { initScrollSurfaces } from './scroll-surface'
import './styles.css'
import './auth-landing.css'
import './workbench-theme.css'
import './spring-motion.css'
import './scroll-surface.css'

initSpringSliders()
initScrollSurfaces()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SolarProvider color="currentColor" size={16}>
      <App />
      <HorizontalScrollControls />
    </SolarProvider>
  </StrictMode>,
)
