// Linguagem: JavaScript (ESM) | arquivo: server.mjs | alvo: Node 20+
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';

const salas = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function enquadrar(obj) {
  const payload = Buffer.from(JSON.stringify(obj));
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function enviar(peer, obj) {
  if (peer && peer.socket.writable) peer.socket.write(enquadrar(obj));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let file = url.pathname;

  if (file === '/') file = '/index.html';
  else if (file.startsWith('/r/')) file = '/target.html';

  const pub = path.join(__dirname, 'public');
  const full = path.join(pub, file);
  if (!full.startsWith(pub)) {
    res.writeHead(403).end('forbidden');
    return;
  }

  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404).end('not found');
      return;
    }
    const ext = path.extname(full);
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
});

server.on('upgrade', (req, socket) => {
  if (!req.url.startsWith('/ws')) return socket.destroy();

  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();

  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const ws = { socket, code: null, role: null, alive: true };

  let buf = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0] & 0x0f;
      const masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) { len = buf.readUInt16BE(2); offset = 4; }
      else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); offset = 10; }
      if (!masked) return;
      if (buf.length < offset + 4 + len) return;

      const mask = buf.slice(offset, offset + 4);
      const data = Buffer.from(buf.slice(offset + 4, offset + 4 + len));
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
      buf = buf.slice(offset + 4 + len);

      if (opcode === 0x8) { socket.end(); return; }
      if (opcode !== 0x1) continue;

      let msg;
      try { msg = JSON.parse(data.toString('utf8')); } catch { continue; }
      tratarMensagem(ws, msg);
    }
  });

  socket.on('close', () => {
    if (!ws.code) return;
    const sala = salas.get(ws.code);
    if (!sala) return;
    if (sala.dono === ws) sala.dono = null;
    if (sala.visita === ws) sala.visita = null;
    if (!sala.dono && !sala.visita) salas.delete(ws.code);
  });

  socket.on('error', () => socket.destroy());
});

function tratarMensagem(ws, msg) {
  switch (msg.type) {
    case 'create': {
      const code = gerarCodigo();
      salas.set(code, { dono: ws, visita: null });
      ws.code = code;
      ws.role = 'dono';
      enviar(ws, { type: 'created', code });
      break;
    }
    case 'join': {
      const sala = salas.get(msg.code);
      if (!sala) return enviar(ws, { type: 'error', error: 'sala não encontrada' });
      if (sala.visita) return enviar(ws, { type: 'error', error: 'sala ocupada' });
      sala.visita = ws;
      ws.code = msg.code;
      ws.role = 'visita';
      enviar(ws, { type: 'joined', code: msg.code });
      enviar(sala.dono, { type: 'peer-ready' });
      break;
    }
    case 'location': {
      const sala = salas.get(msg.code);
      if (!sala || ws.role !== 'visita' || !sala.dono) return;
      enviar(sala.dono, { type: 'location', data: msg.data });
      break;
    }
    case 'leave': {
      if (ws.code && salas.has(ws.code)) {
        const sala = salas.get(ws.code);
        if (sala.visita === ws) sala.visita = null;
        if (sala.dono === ws) sala.dono = null;
        if (!sala.dono && !sala.visita) salas.delete(ws.code);
      }
      break;
    }
  }
}

function gerarCodigo() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s.slice(0, 3) + '-' + s.slice(3);
}

server.listen(PORT, HOST, () => {
  console.log(`Mapa em http://${HOST}:${PORT}`);
});
