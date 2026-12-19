// DISCORD: mostra "Jogando LAST LINE" no perfil (modo, mapa, placar e botão "Entrar na sala").
// Conversa direto com o Discord aberto no PC (pipe local \\?\pipe\discord-ipc-N): nada passa pela internet por aqui.
// Precisa do ID de um aplicativo criado em discord.com/developers (CLIENT_ID abaixo). Vazio = desligado.
const net = require('net');

const CLIENT_ID = '';   // Application ID do app "LAST LINE" no Discord Developer Portal
const START = Math.floor(Date.now() / 1000);

let sock = null, ready = false, want = false, retry = null, last = null, lastSent = 0, pendingT = null, nonce = 0;

function frame(op, obj) { const body = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(8); h.writeInt32LE(op, 0); h.writeInt32LE(body.length, 4); return Buffer.concat([h, body]); }

function connect(n = 0) {
  if (!want || !CLIENT_ID || sock) return;
  if (n > 9) { retry = setTimeout(() => connect(0), 30000); return; }   // Discord fechado: tenta de novo em 30 s
  const s = net.createConnection(`\\\\?\\pipe\\discord-ipc-${n}`);
  s.once('error', () => { s.destroy(); if (sock === s) sock = null; connect(n + 1); });
  s.once('connect', () => {
    sock = s; s.removeAllListeners('error');
    s.on('error', () => {});
    s.on('close', () => { sock = null; ready = false; if (want) retry = setTimeout(() => connect(0), 15000); });
    let buf = Buffer.alloc(0);
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) { const len = buf.readInt32LE(4); if (buf.length < 8 + len) break; let msg = null; try { msg = JSON.parse(buf.slice(8, 8 + len).toString()); } catch { /* ok */ } buf = buf.slice(8 + len);
        if (msg?.evt === 'READY') { ready = true; if (last) send(last, true); } }
    });
    s.write(frame(0, { v: 1, client_id: CLIENT_ID }));
  });
}

function activity(p, site) {
  if (!p) return null;
  const clip = (t, n = 120) => String(t || '').slice(0, n);
  const a = { details: clip(p.details) || 'No menu', state: clip(p.state) || undefined, timestamps: { start: p.since ? Math.floor(p.since / 1000) : START },
    assets: { large_image: 'logo', large_text: 'LAST LINE · FPS grátis' }, instance: false };
  const code = /^[A-Za-z0-9_-]{1,16}$/.test(p.sala || '') ? p.sala : null;
  a.buttons = code ? [{ label: 'Entrar na sala', url: `${site}?sala=${code}` }, { label: 'Jogar grátis', url: site }] : [{ label: 'Jogar grátis', url: site }];
  if (!a.state) delete a.state;
  return a;
}

function send(act, force) {
  if (!sock || !ready) return;
  const now = Date.now(), gap = 15000 - (now - lastSent);   // o Discord aceita no máximo 1 mudança a cada 15 s
  if (!force && gap > 0) { clearTimeout(pendingT); pendingT = setTimeout(() => send(last, true), gap); return; }
  lastSent = now;
  try { sock.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: act }, nonce: String(++nonce) })); } catch { /* ok */ }
}

module.exports = {
  enabled: () => !!CLIENT_ID,
  start() { want = true; connect(0); },
  stop() { want = false; clearTimeout(retry); clearTimeout(pendingT); if (sock) { try { sock.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid }, nonce: String(++nonce) })); } catch { /* ok */ } sock.destroy(); } sock = null; ready = false; },
  set(p, site) { const a = activity(p, site); const key = JSON.stringify(a); if (key === JSON.stringify(last)) return; last = a; send(a, false); }
};
