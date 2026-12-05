// Local development server: static web/ plus the real application routes on a fake DB.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { application } from '../functions/routes.mjs';
import { createMemoryDb, LocalError } from './fake-db.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const webRoot = resolve(here, '..', 'web');
const port = Number(process.env.PORT || 8123);

const db = createMemoryDb();
const handle = application({ db, BackendError: LocalError });

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname.startsWith('/functions/v1/app/') || url.pathname === '/functions/v1/app') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) throw new LocalError('payload_too_large', 413);
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body }),
      });
      const response = await handle({ request, user: null });
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'cache-control': 'no-store' });
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    const target = resolve(webRoot, rel || 'index.html');
    if (target !== webRoot && !target.startsWith(webRoot + sep)) throw new LocalError('forbidden', 403);
    const file = url.pathname === '/' ? resolve(webRoot, 'index.html') : target;
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (error) {
    const status = error instanceof LocalError ? error.status : error.code === 'ENOENT' ? 404 : 500;
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: false, error: error.code || 'local_failure' }));
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Gas Pol local: http://127.0.0.1:${port}/`);
});
