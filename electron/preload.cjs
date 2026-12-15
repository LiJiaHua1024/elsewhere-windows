'use strict'
const { contextBridge, ipcRenderer } = require('electron')

const listeners = new Set()
ipcRenderer.on('desktop:network-event', (_event, payload) => {
  for (const listener of listeners) listener(payload)
})
const syncCall = (channel, ...args) => {
  const result = ipcRenderer.sendSync(channel, ...args)
  if (!result?.ok) throw new Error(result?.error || 'Desktop operation failed')
  return result.value
}
contextBridge.exposeInMainWorld('ElsewhereDesktop', {
  platform: process.platform,
  version: '0.8.0-win.2',
  readSecret: (key) => syncCall('desktop:secret-read', key),
  writeSecret: (key, value) => syncCall('desktop:secret-write', key, value),
  secretStatus: () => syncCall('desktop:secret-status'),
  openRequest: (request) => ipcRenderer.invoke('desktop:network-open', request),
  pullRequest: (id) => ipcRenderer.send('desktop:network-pull', id),
  cancelRequest: (id) => ipcRenderer.send('desktop:network-cancel', id),
  onNetworkEvent: (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
  openDataFolder: () => ipcRenderer.invoke('desktop:open-data-folder'),
  setTheme: (theme) => ipcRenderer.send('desktop:theme', theme),
  onFullscreenChange: (listener) => {
    const handler = (_event, fullscreen) => listener(Boolean(fullscreen))
    ipcRenderer.on('desktop:fullscreen', handler)
    return () => ipcRenderer.removeListener('desktop:fullscreen', handler)
  },
  minimize: () => ipcRenderer.send('desktop:window', 'minimize'),
  maximize: () => ipcRenderer.send('desktop:window', 'maximize'),
  close: () => ipcRenderer.send('desktop:window', 'close'),
  onAction: (listener) => {
    const handler = (_event, action) => listener(action)
    ipcRenderer.on('desktop:action', handler)
    return () => ipcRenderer.removeListener('desktop:action', handler)
  },
})
