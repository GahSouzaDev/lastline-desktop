// Ponte mínima entre o jogo e o app: o site só ganha "fechar o jogo" e a versão do app. Nada de arquivos, nada de Node.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lastlineApp', {
  quit: () => ipcRenderer.send('ll-quit'),
  version: process.argv.find((a) => a.startsWith('--ll-version='))?.slice(13) || ''
});
