import { desktop } from './bridge.js'

// Do not patch window.fetch or pretend to be an Android device.
if (desktop && typeof document !== 'undefined') {
  document.documentElement.dataset.desktop = ''
  const dragArea = document.createElement('div')
  dragArea.className = 'desktopTitlebarDrag'
  dragArea.setAttribute('aria-hidden', 'true')
  document.body.appendChild(dragArea)
}
