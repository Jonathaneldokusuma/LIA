// Small, fixed bridge between Lia's page and the desktop window. No Node access for the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('liaDesktop', {
  ignoreMouse: ignore => ipcRenderer.send('lia:ignore-mouse', Boolean(ignore)),
  moveBy: (dx, dy) => ipcRenderer.send('lia:move-by', Number(dx) || 0, Number(dy) || 0),
  focus: () => ipcRenderer.send('lia:focus'),
  menu: () => ipcRenderer.send('lia:menu'),
  on: callback => ipcRenderer.on('lia', (_, message) => callback(String(message)))
});
