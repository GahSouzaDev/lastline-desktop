// Ponte mínima entre o jogo e o app: o site só ganha as funções do app (fechar, preferências, Discord, aviso de partida).
// Nada de arquivos, nada de Node. O app confere cada pedido (só aceita vindo do próprio LAST LINE e só as chaves conhecidas).
const { contextBridge, ipcRenderer } = require('electron');

const arg = (k) => { const p = `--ll-${k}=`; const a = process.argv.find((x) => x.startsWith(p)); return a ? a.slice(p.length) : ''; };
let prefs = {}; try { prefs = JSON.parse(decodeURIComponent(arg('prefs'))) || {}; } catch { prefs = {}; }
const on = (ch) => (cb) => { if (typeof cb === 'function') ipcRenderer.on(ch, (_e, v) => { try { cb(v); } catch { /* ok */ } }); };

contextBridge.exposeInMainWorld('lastlineApp', {
  version: arg('version'),
  hz: Number(arg('hz')) || 0,                       // frequência do monitor onde a janela abriu
  prefs: Object.freeze({ ...prefs }),               // como o app ABRIU (V-Sync e motor gráfico só mudam ao reabrir)
  vsync: prefs.vsync !== false,
  quit: () => ipcRenderer.send('ll-quit'),
  relaunch: () => ipcRenderer.send('ll-relaunch'),
  setPref: (key, val) => ipcRenderer.send('ll-pref', String(key), val),
  match: (inMatch, started) => ipcRenderer.send('ll-match', !!inMatch, !!started),
  presence: (p) => ipcRenderer.send('ll-presence', p && typeof p === 'object' ? { details: String(p.details || ''), state: String(p.state || ''), sala: String(p.sala || ''), since: Number(p.since) || 0 } : null),
  onMinimize: on('ll-min'),
  onHz: on('ll-hz'),
  onJoin: on('ll-join'),
  updState: () => ipcRenderer.invoke('ll-upd-get'),   // atualização: { state: idle|downloading|ready|installing, percent, version }
  onUpdate: on('ll-upd'),
  installUpdate: (o) => ipcRenderer.send('ll-upd-install', { reopen: !(o && o.reopen === false) }),   // reopen:false = instala e fica fechado
  updModes: 2   // o jogo sabe que dá para escolher ATUALIZAR E FECHAR
});
