// LAST LINE para Windows: uma janela própria que abre o jogo do site, sempre na placa de vídeo dedicada.
// O JOGO vem do servidor (atualizou o site, o app já roda a versão nova). O APP em si se atualiza sozinho pelo GitHub (Releases).
const { app, BrowserWindow, shell, Menu, session, ipcMain, screen, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const discord = require('./discord');

// LL_URL só vale rodando do código (npm start), nunca no app instalado
const GAME_URL = (!app.isPackaged && process.env.LL_URL) || 'https://lastline.app.br/jogar';
const GAME_HOST = new URL(GAME_URL).hostname;
const SITE_URL = 'https://lastline.app.br/jogar';   // link público da sala (botão "Entrar na sala" do Discord)

// PREFERÊNCIAS DO APP (Configurações › Vídeo › APP PARA WINDOWS): %APPDATA%\LAST LINE\preferencias.json
const PREFS = path.join(app.getPath('userData'), 'preferencias.json');
const DEFAULTS = { intro: true, vsync: true, angle: 'default', fullscreen: false, priority: true, flash: true, discord: true, ecoMin: true, win: null };
const ANGLES = new Set(['default', 'd3d11', 'd3d11on12', 'vulkan', 'gl']);
const readPrefs = () => { try { return { ...DEFAULTS, ...(JSON.parse(fs.readFileSync(PREFS, 'utf8')) || {}) }; } catch { return { ...DEFAULTS }; } };
const prefs = readPrefs();
const savePrefs = () => { try { fs.writeFileSync(PREFS, JSON.stringify(prefs)); } catch { /* ok */ } };
// o que o JOGO pode mudar (e de que tipo): nada além disso entra no arquivo
const SETTABLE = { intro: 'boolean', vsync: 'boolean', angle: 'angle', fullscreen: 'boolean', priority: 'boolean', flash: 'boolean', discord: 'boolean', ecoMin: 'boolean' };

// PLACA DE VÍDEO DEDICADA: notebooks com duas placas (Intel + NVIDIA/AMD) usam a mais forte, sem mexer no Windows.
app.commandLine.appendSwitch('force_high_performance_gpu');
// o jogo não desacelera quando a janela perde o foco por um instante (alt+tab, notificação)
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
// V-SYNC desligado: o FPS passa da frequência do monitor (como no LoL). Só muda ao abrir o app.
if (!prefs.vsync) { app.commandLine.appendSwitch('disable-gpu-vsync'); app.commandLine.appendSwitch('disable-frame-rate-limit'); }
// MOTOR GRÁFICO: DirectX 11 (padrão), DirectX 11 sobre 12, Vulkan ou OpenGL. Se o escolhido quebrar, volta ao padrão sozinho.
if (prefs.angle !== 'default' && ANGLES.has(prefs.angle)) app.commandLine.appendSwitch('use-angle', prefs.angle);

// CONVITE: lastline://sala/CODIGO abre o app já entrando na sala
const PROTO = 'lastline';
if (app.isPackaged) app.setAsDefaultProtocolClient(PROTO);
const salaFrom = (argv) => { for (const a of argv || []) { const m = /^lastline:\/\/+sala\/([A-Za-z0-9_-]{1,16})/i.exec(String(a)); if (m) return m[1].toUpperCase(); } return null; };

// só uma janela do jogo por vez: abrir de novo traz a que já existe para a frente
if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null, splash = null;

// ABERTURA (como Riot → LoL): logo do estúdio e depois o do LAST LINE, sem janela e sem fundo, enquanto o jogo carrega escondido.
// Some quando o jogo está pronto (no mínimo ~3 s; se a internet demorar, o logo do LAST LINE fica "respirando" até carregar).
const INTRO_MS = 3000;
function showSplash() {
  try {
    const d = screen.getPrimaryDisplay().workArea, w = Math.min(600, d.width - 80), h = Math.min(400, d.height - 80);
    splash = new BrowserWindow({ width: w, height: h, x: Math.round(d.x + (d.width - w) / 2), y: Math.round(d.y + (d.height - h) / 2),
      frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: false, alwaysOnTop: true, focusable: false, hasShadow: false, show: false,
      backgroundColor: '#00000000', title: 'LAST LINE', icon: path.join(__dirname, 'build', 'icon.png'),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, javascript: false } });
    splash.setIgnoreMouseEvents(true);
    splash.loadFile(path.join(__dirname, 'splash.html'));
    splash.once('ready-to-show', () => splash?.showInactive());
    splash.on('closed', () => { splash = null; });
  } catch { splash = null; }
}
function endSplash(show) {
  if (!splash) return show();
  const s = splash; splash = null;
  try { s.webContents.insertCSS('body .s{transition:opacity .35s;opacity:0!important}'); } catch { /* ok */ }
  setTimeout(() => { show(); setTimeout(() => { try { s.destroy(); } catch { /* ok */ } }, 120); }, 330);
}
const fromGame = (e) => { try { return new URL(e.senderFrame?.url || e.sender.getURL()).hostname === GAME_HOST; } catch { return false; } };

// PERMISSÕES: o Electron aceitaria QUALQUER pedido do site (câmera, microfone, localização...). Aqui só passa o que o jogo usa.
const ALLOWED = new Set(['pointerLock', 'fullscreen', 'clipboard-sanitized-write', 'keyboardLock']);
function lockPermissions() {
  const s = session.defaultSession;
  const ours = (url) => { try { return new URL(url).hostname === GAME_HOST; } catch { return false; } };
  s.setPermissionRequestHandler((wc, perm, cb, details) => cb(ALLOWED.has(perm) && ours(details.requestingUrl || wc.getURL())));
  s.setPermissionCheckHandler((wc, perm, origin) => ALLOWED.has(perm) && ours(origin));
  s.on('will-download', (e) => e.preventDefault());   // o app não baixa arquivos (nada de .exe vindo de link)
}

// JANELA: volta no mesmo monitor, tamanho e posição de quando foi fechada (se aquele monitor ainda existir)
function savedBounds() {
  const b = prefs.win; if (!b || !(b.width > 400 && b.height > 300)) return null;
  const onScreen = screen.getAllDisplays().some((d) => { const a = d.workArea; return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y < a.y + a.height - 80 && b.y + 40 > a.y; });
  return onScreen ? b : null;
}
const hzOf = (d) => { try { return Math.round(d.displayFrequency) || 0; } catch { return 0; } };

function createWindow(firstSala) {
  const b = savedBounds();
  const hz = hzOf(b ? screen.getDisplayMatching(b) : screen.getPrimaryDisplay());
  const pagePrefs = { intro: prefs.intro, vsync: prefs.vsync, angle: prefs.angle, fullscreen: prefs.fullscreen, priority: prefs.priority, flash: prefs.flash, discord: prefs.discord, ecoMin: prefs.ecoMin };
  win = new BrowserWindow({
    width: b?.width || 1600, height: b?.height || 900, x: b?.x, y: b?.y, minWidth: 1024, minHeight: 600,
    backgroundColor: '#05070b',
    title: 'LAST LINE',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      backgroundThrottling: false, spellcheck: false,
      devTools: !app.isPackaged,           // F12 / Ctrl+Shift+I desligados na versão para jogadores
      contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
      preload: path.join(__dirname, 'preload.js'),   // a ponte: só as funções do app (fechar, preferências, Discord...), nada de arquivos
      additionalArguments: ['--ll-version=' + app.getVersion(), '--ll-hz=' + hz, '--ll-prefs=' + encodeURIComponent(JSON.stringify(pagePrefs))]
    }
  });
  Menu.setApplicationMenu(null);
  // o site reconhece o app (esconde o botão "Baixar para Windows" aqui dentro)
  win.webContents.setUserAgent(win.webContents.getUserAgent() + ' LastLineDesktop/' + app.getVersion());
  const t0 = Date.now(); let painted = false, loaded = false, shown = false;
  const reveal = () => {
    if (shown) return; shown = true;
    if (prefs.fullscreen || prefs.win?.full) win.setFullScreen(true);
    else if (!b || prefs.win?.max !== false) win.maximize();
    win.show(); win.focus();
  };
  // com abertura: troca quando ela terminou (~3 s) E o jogo já carregou; sem abertura: mostra assim que pintar
  const tryReveal = () => { if (!painted || shown) return; if (!splash) return reveal(); if (loaded) setTimeout(() => endSplash(reveal), Math.max(0, INTRO_MS - (Date.now() - t0))); };
  win.once('ready-to-show', () => { painted = true; tryReveal(); });
  win.webContents.once('did-finish-load', () => { loaded = true; tryReveal(); });
  setTimeout(() => endSplash(reveal), 15000);   // nunca fica preso na abertura (internet lenta)
  win.loadURL(firstSala ? `${GAME_URL}?sala=${firstSala}` : GAME_URL);

  // guarda monitor / tamanho / tela cheia ao fechar
  win.on('close', () => { try { const n = win.getNormalBounds(); prefs.win = { x: n.x, y: n.y, width: n.width, height: n.height, max: win.isMaximized(), full: win.isFullScreen() }; savePrefs(); } catch { /* ok */ } });

  // ECONOMIA: minimizado, o jogo desenha quase nada (a conexão e a partida continuam)
  win.on('minimize', () => { if (prefs.ecoMin) win.webContents.send('ll-min', true); });
  win.on('restore', () => win.webContents.send('ll-min', false));
  win.on('focus', () => win.flashFrame(false));
  win.on('moved', () => { try { const h = hzOf(screen.getDisplayMatching(win.getBounds())); if (h) win.webContents.send('ll-hz', h); } catch { /* ok */ } });   // mudou de monitor: os menus seguem o novo

  // links de fora do jogo (redes sociais, Discord, GitHub...) abrem no navegador normal
  const external = (url) => { try { const u = new URL(url); return (u.protocol !== 'https:' && app.isPackaged) || u.hostname !== GAME_HOST; } catch { return true; } };
  const openOut = (url) => { try { const u = new URL(url); if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(url); } catch { /* ignora */ } };
  win.webContents.setWindowOpenHandler(({ url }) => { if (external(url)) { openOut(url); return { action: 'deny' }; } win.loadURL(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (external(url)) { e.preventDefault(); openOut(url); } });

  // F11 = tela cheia · F5 = recarregar
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (input.key === 'F5') { hardReload(); e.preventDefault(); }
  });

  /* JOGO TRAVADO: antes o F5 não fazia nada (a página travada não recarrega) e a janela não fechava: só pelo Gerenciador de Tarefas.
     Agora: F5 com o jogo travado derruba a página e recarrega; travou por 4 s → aviso com RECARREGAR / FECHAR / ESPERAR; fechar a janela travada fecha de verdade; se a página cair, recarrega sozinha. */
  let hung = false, hungTimer = null, asking = false;
  function hardReload() { if (!win || win.isDestroyed()) return; if (hung) { try { win.webContents.forcefullyCrashRenderer(); } catch { /* ok */ } } hung = false; win.webContents.reload(); }
  win.webContents.on('unresponsive', () => {
    hung = true; clearTimeout(hungTimer);
    hungTimer = setTimeout(async () => {
      if (!hung || asking || !win || win.isDestroyed()) return; asking = true;
      const r = await dialog.showMessageBox(win, { type: 'warning', title: 'LAST LINE', message: 'O jogo parou de responder', detail: 'Você pode recarregar o jogo (volta para o menu, sua conta continua conectada), fechar o jogo ou esperar mais um pouco.', buttons: ['RECARREGAR O JOGO', 'FECHAR O JOGO', 'ESPERAR'], defaultId: 0, cancelId: 2, noLink: true });
      asking = false; if (!win || win.isDestroyed()) return;
      if (r.response === 0) hardReload(); else if (r.response === 1) win.destroy();
    }, 4000);
  });
  win.webContents.on('responsive', () => { hung = false; clearTimeout(hungTimer); });
  win.webContents.on('render-process-gone', (e, d) => { hung = false; if (d.reason !== 'clean-exit' && win && !win.isDestroyed()) setTimeout(() => { if (win && !win.isDestroyed()) win.loadURL(GAME_URL); }, 500); });
  win.on('close', (e) => { if (hung) { e.preventDefault(); setImmediate(() => { if (win && !win.isDestroyed()) win.destroy(); }); } });

  // sem internet ou servidor fora do ar: mostra um aviso e tenta de novo em 5 s
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;
    const html = `<body style="margin:0;background:#05070b;color:#e9edf3;font:16px system-ui;display:grid;place-items:center;height:100vh"><div style="text-align:center"><h2>Não foi possível conectar ao LAST LINE</h2><p>Verifique a internet. Tentando de novo em 5 segundos…</p></div></body>`;
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    setTimeout(() => { if (win && !win.isDestroyed()) win.loadURL(GAME_URL); }, 5000);
  });
}

// ATUALIZAÇÃO AUTOMÁTICA (GitHub Releases), como no LoL: confere ao abrir (e a cada 1 h), baixa mostrando a porcentagem no jogo
// (JOGAR fica cinza enquanto baixa) e, pronta, o JOGO pede para instalar quando o jogador está FORA da partida. Instala em silêncio e reabre na versão nova.
// Se a partida está rolando, espera ela acabar. Se o jogador fechar antes, instala ao fechar.
let upd = { state: 'idle', percent: 0, version: '' }, updater = null;
function setUpd(n) { upd = { ...upd, ...n }; try { win?.webContents.send('ll-upd', upd); } catch { /* janela fechando */ } }
ipcMain.handle('ll-upd-get', (e) => (fromGame(e) ? upd : null));
ipcMain.on('ll-upd-install', (e, o) => {
  if (!fromGame(e) || !updater || upd.state !== 'ready' || inMatch) return;   // nunca no meio da partida
  setUpd({ state: 'installing' }); setTimeout(() => { try { updater.quitAndInstall(true, !(o && o.reopen === false)); } catch { setUpd({ state: 'ready' }); } }, 600);
});
function autoUpdate() {
  if (!app.isPackaged) { if (process.env.LL_SIM_UPD) simUpdate(); return; }
  let autoUpdater; try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  updater = autoUpdater; autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true;
  let lastPct = -1;
  autoUpdater.on('update-available', (info) => { lastPct = -1; setUpd({ state: 'downloading', percent: 0, version: String(info?.version || '').replace(/[^0-9.]/g, '') }); });
  autoUpdater.on('download-progress', (p) => { const pct = Math.floor(Number(p?.percent) || 0); if (pct !== lastPct) { lastPct = pct; setUpd({ state: 'downloading', percent: pct }); } });
  autoUpdater.on('update-downloaded', (info) => setUpd({ state: 'ready', percent: 100, version: String(info?.version || upd.version).replace(/[^0-9.]/g, '') }));
  autoUpdater.on('update-not-available', () => { if (upd.state !== 'ready') setUpd({ state: 'idle', percent: 0 }); });
  autoUpdater.on('error', () => { if (upd.state !== 'ready' && upd.state !== 'installing') setUpd({ state: 'idle', percent: 0 }); });   // sem internet / GitHub fora: libera o JOGAR e tenta de novo depois
  const check = () => { if (upd.state === 'idle') autoUpdater.checkForUpdates().catch(() => {}); };
  setTimeout(check, 1500); setInterval(check, 60 * 60 * 1000);
}

// SÓ NO DESENVOLVIMENTO (app não instalado + LL_SIM_UPD=1): finge uma atualização para testar a tela de ATUALIZANDO sem lançar versão
function simUpdate() {
  let p = 0; updater = { quitAndInstall: () => { console.log('[sim] quitAndInstall'); setUpd({ state: 'idle', percent: 0 }); } };
  setTimeout(() => { setUpd({ state: 'downloading', percent: 0, version: '9.9.9' }); const t = setInterval(() => { p += 7; if (p >= 100) { clearInterval(t); setUpd({ state: 'ready', percent: 100 }); } else setUpd({ state: 'downloading', percent: p }); }, 700); }, Number(process.env.LL_SIM_UPD) || 4000);
}

// PRIORIDADE ALTA no Windows enquanto há partida (o jogo e a placa de vídeo ganham mais tempo de processador); volta ao normal no menu
let inMatch = false;
function setPriority(high) {
  const lvl = high && prefs.priority ? os.constants.priority.PRIORITY_HIGH : os.constants.priority.PRIORITY_NORMAL;
  const pids = new Set([process.pid]);
  try { pids.add(win.webContents.getOSProcessId()); } catch { /* ok */ }
  try { for (const m of app.getAppMetrics()) if (m.type === 'GPU') pids.add(m.pid); } catch { /* ok */ }
  for (const pid of pids) { try { os.setPriority(pid, lvl); } catch { /* sem permissão: segue normal */ } }
}

// ---- PONTE COM O JOGO (tudo conferido: só aceita pedidos vindos do próprio LAST LINE) ----
ipcMain.on('ll-quit', (e) => { if (fromGame(e)) app.quit(); });
ipcMain.on('ll-relaunch', (e) => { if (fromGame(e)) { app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== '--sem-abertura'), '--sem-abertura'] }); app.quit(); } });   // reabrir pelas configurações: sem abertura
ipcMain.on('ll-pref', (e, key, val) => {
  if (!fromGame(e) || !Object.prototype.hasOwnProperty.call(SETTABLE, key)) return;
  const t = SETTABLE[key];
  if (t === 'boolean' && typeof val === 'boolean') prefs[key] = val;
  else if (t === 'angle' && ANGLES.has(val)) prefs[key] = val;
  else return;
  savePrefs();
  if (key === 'discord') { if (val) discord.start(); else discord.stop(); }
  if (key === 'priority') setPriority(inMatch);
});
ipcMain.on('ll-match', (e, on, started) => {
  if (!fromGame(e)) return;
  inMatch = !!on; setPriority(inMatch);
  // AVISO: a partida começou e você está em outra janela → o ícone pisca na barra de tarefas
  if (on && started && prefs.flash && win && !win.isFocused()) win.flashFrame(true);
});
ipcMain.on('ll-presence', (e, p) => { if (fromGame(e) && prefs.discord) discord.set(p, SITE_URL); });

// GPU com o motor gráfico escolhido falhou ao abrir: volta para o padrão e reabre (o jogador nunca fica com tela preta)
let gpuFails = 0;
app.on('child-process-gone', (e, d) => {
  if (d.type !== 'GPU' || prefs.angle === 'default' || d.reason === 'clean-exit') return;
  if (++gpuFails >= 2) { prefs.angle = 'default'; savePrefs(); app.relaunch(); app.exit(0); }
});

app.on('second-instance', (e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore(); win.focus();
  const sala = salaFrom(argv); if (sala) win.webContents.send('ll-join', sala);   // convite com o app já aberto: o jogo pergunta antes de trocar de sala
});

app.whenReady().then(async () => {
  lockPermissions();
  if (prefs.intro && !process.argv.includes('--sem-abertura')) showSplash();
  createWindow(salaFrom(process.argv));
  autoUpdate();
  if (prefs.discord) discord.start();
  // registra QUAL placa o app está usando (para conferir): %APPDATA%\LAST LINE\placa-de-video.txt
  try {
    const info = await app.getGPUInfo('complete');
    const gpus = (info.gpuDevice || []).map((g) => `${g.active ? '[EM USO] ' : '         '}${g.deviceString || ''} (vendor 0x${(g.vendorId || 0).toString(16)})`).join('\n');
    fs.writeFileSync(path.join(app.getPath('userData'), 'placa-de-video.txt'), `App ${app.getVersion()}\nMotor gráfico: ${prefs.angle}\nV-Sync: ${prefs.vsync ? 'ligado' : 'desligado'}\nRenderizador: ${info.auxAttributes?.glRenderer || '?'}\n\nPlacas:\n${gpus}\n`);
  } catch { /* ok */ }
});

app.on('window-all-closed', () => { discord.stop(); app.quit(); });
