'use strict';
/** Local static server with the same headers as the production origin: `node scripts/serve.js [port]`. */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp'
};
const HEADERS = {
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cache-control': 'no-store',
  'permissions-policy': 'accelerometer=(), camera=(), geolocation=(self), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
  // Production CSP without `upgrade-insecure-requests`, which would break plain HTTP on localhost.
  'content-security-policy': [
    "default-src 'self'", "base-uri 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'",
    "script-src 'self' https://challenges.cloudflare.com", "style-src 'self'", "img-src 'self' data: https:", "media-src 'self'",
    "font-src 'self' data:", "connect-src 'self' https://api.github.com https://api.open-meteo.com",
    'frame-src https://www.youtube.com https://www.youtube-nocookie.com'
  ].join('; ')
};

function handle(request, response) {
  let file;
  try { file = path.join(ROOT, decodeURIComponent(new URL(request.url, 'http://localhost').pathname)); } catch (_) { file = ''; }
  if (file && file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  const hidden = path.relative(ROOT, file).split(path.sep).some((part) => part.startsWith('.'));
  if (!file.startsWith(ROOT) || hidden || !fs.existsSync(file)) {
    response.writeHead(404, { ...HEADERS, 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
    return;
  }
  response.writeHead(200, { ...HEADERS, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
}

function serve(port = 0) {
  return new Promise((resolve) => {
    const server = http.createServer(handle);
    server.listen(port, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

module.exports = { serve };
if (require.main === module) serve(Number(process.argv[2]) || 8080).then(({ base }) => console.log(base));
