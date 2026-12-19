// LAST LINE para Windows: uma janela própria que abre o jogo do site, sempre na placa de vídeo dedicada.
// O JOGO vem do servidor (atualizou o site, o app já roda a versão nova). O APP em si se atualiza sozinho pelo GitHub (Releases).
const { app, BrowserWindow, shell, Menu, session, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

// LL_URL só vale rodando do código (npm start), nunca no app instalado
const GAME_URL = (!app.isPackaged && process.env.LL_URL) || 'https://lastline.app.br/jogar';
const GAME_HOST = new URL(GAME_URL).hostname;

// PLACA DE VÍDEO DEDICADA: notebooks com duas placas (Intel + NVIDIA/AMD) usam a mais forte, sem mexer no Windows.
app.commandLine.appendSwitch('force_high_performance_gpu');
// o jogo não desacelera quando a janela perde o foco por um instante (alt+tab, notificação)
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// só uma janela do jogo por vez: abrir de novo traz a que já existe para a frente
if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null;

// PERMISSÕES: o Electron aceitaria QUALQUER pedido do site (câmera, microfone, localização...). Aqui só passa o que o jogo usa.
const ALLOWED = new Set(['pointerLock', 'fullscreen', 'clipboard-sanitized-write', 'keyboardLock']);
function lockPermissions() {
  const s = session.defaultSession;
  const ours = (url) => { try { return new URL(url).hostname === GAME_HOST; } catch { return false; } };
  s.setPermissionRequestHandler((wc, perm, cb, details) => cb(ALLOWED.has(perm) && ours(details.requestingUrl || wc.getURL())));
  s.setPermissionCheckHandler((wc, perm, origin) => ALLOWED.has(perm) && ours(origin));
  s.on('will-download', (e) => e.preventDefault());   // o app não baixa arquivos (nada de .exe vindo de link)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 1024, minHeight: 600,
    backgroundColor: '#05070b',
    title: 'LAST LINE',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      backgroundThrottling: false, spellcheck: false,
      devTools: !app.isPackaged,           // F12 / Ctrl+Shift+I desligados na versão para jogadores
      contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
      preload: path.join(__dirname, 'preload.js'),   // só expõe window.lastlineApp.quit() para o botão ⏻ › FECHAR O JOGO
      additionalArguments: ['--ll-version=' + app.getVersion()]
    }
  });
  Menu.setApplicationMenu(null);
  // o site reconhece o app (esconde o botão "Baixar para Windows" aqui dentro)
  win.webContents.setUserAgent(win.webContents.getUserAgent() + ' LastLineDesktop/' + app.getVersion());
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.loadURL(GAME_URL);

  // links de fora do jogo (redes sociais, Discord, GitHub...) abrem no navegador normal
  const external = (url) => { try { const u = new URL(url); return (u.protocol !== 'https:' && app.isPackaged) || u.hostname !== GAME_HOST; } catch { return true; } };
  const openOut = (url) => { try { const u = new URL(url); if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(url); } catch { /* ignora */ } };
  win.webContents.setWindowOpenHandler(({ url }) => { if (external(url)) { openOut(url); return { action: 'deny' }; } win.loadURL(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (external(url)) { e.preventDefault(); openOut(url); } });

  // F11 = tela cheia · F5 = recarregar
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (input.key === 'F5') { win.webContents.reload(); e.preventDefault(); }
  });

  // sem internet ou servidor fora do ar: mostra um aviso e tenta de novo em 5 s
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;
    const html = `<body style="margin:0;background:#05070b;color:#e9edf3;font:16px system-ui;display:grid;place-items:center;height:100vh"><div style="text-align:center"><h2>Não foi possível conectar ao LAST LINE</h2><p>Verifique a internet. Tentando de novo em 5 segundos…</p></div></body>`;
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    setTimeout(() => { if (win && !win.isDestroyed()) win.loadURL(GAME_URL); }, 5000);
  });
}

// ATUALIZAÇÃO AUTOMÁTICA (GitHub Releases): confere ao abrir e a cada 4 h, baixa em segundo plano e instala quando o jogador FECHA o jogo (nunca no meio da partida).
function autoUpdate() {
  if (!app.isPackaged) return;
  let autoUpdater; try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-downloaded', (info) => {
    const js = `(() => { if (document.getElementById('ll-upd')) return; const d = document.createElement('div'); d.id = 'll-upd'; d.textContent = 'Nova versão do app LAST LINE (${String(info.version).replace(/[^0-9.]/g, '')}) pronta: instala sozinha quando você fechar o jogo.'; d.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:99999;background:#10151be8;color:#f1c232;border:1px solid #f1c23288;border-radius:8px;padding:9px 16px;font:600 13px system-ui;pointer-events:none'; document.body.appendChild(d); setTimeout(() => d.remove(), 9000); })();`;
    try { win?.webContents.executeJavaScript(js); } catch { /* sem aviso */ }
  });
  autoUpdater.on('error', () => { /* sem internet / GitHub fora: tenta de novo depois */ });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 8000); setInterval(check, 4 * 60 * 60 * 1000);
}

// FECHAR O JOGO (menu do botão ⏻): só aceita o pedido vindo do próprio LAST LINE
ipcMain.on('ll-quit', (e) => { try { if (new URL(e.senderFrame?.url || e.sender.getURL()).hostname === GAME_HOST) app.quit(); } catch { /* ignora */ } });

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  lockPermissions();
  createWindow();
  autoUpdate();
  // registra QUAL placa o app está usando (para conferir): %APPDATA%\LAST LINE\placa-de-video.txt
  try {
    const info = await app.getGPUInfo('complete');
    const gpus = (info.gpuDevice || []).map((g) => `${g.active ? '[EM USO] ' : '         '}${g.deviceString || ''} (vendor 0x${(g.vendorId || 0).toString(16)})`).join('\n');
    fs.writeFileSync(path.join(app.getPath('userData'), 'placa-de-video.txt'), `App ${app.getVersion()}\nRenderizador: ${info.auxAttributes?.glRenderer || '?'}\n\nPlacas:\n${gpus}\n`);
  } catch { /* ok */ }
});

app.on('window-all-closed', () => app.quit());
