// server.js — servidor estático sin dependencias.  Uso:  node server.js [puerto]
// Sirve solo los archivos de la app (carpeta plana) y muestra la dirección para abrirla desde el celular.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] || process.env.PORT) || 8080;
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' };
const FILES = new Set(['index.html', 'styles.css', 'app.js', 'ai.js', 'budget.js', 'chart.js', 'config.js', 'engine.js', 'market.js', 'util.js']);

const server = http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const name = path === '/' ? 'index.html' : path.slice(1);
  if (!FILES.has(name)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('No encontrado'); return; }
  try {
    const body = await readFile(join(dir, name));
    res.writeHead(200, { 'Content-Type': TYPES[name.split('.').pop()], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  } catch { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Error leyendo el archivo'); }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`\nExpecter listo.\n  En este equipo:  http://localhost:${port}`);
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) console.log(`  En tu celular:   http://${i.address}:${port}  (misma red Wi-Fi)`);
  }
  console.log('\nCtrl+C para detener.\n');
});
