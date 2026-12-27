import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
]);
const port = Number(process.env.DEMO_PORT ?? 8790);
createServer(async (request, response) => {
  const asset = assets.get(request.url);
  if (!asset || request.method !== 'GET') {
    response.writeHead(404).end();
    return;
  }
  try {
    const [name, type] = asset;
    const content = await readFile(new URL('../demo/' + name, import.meta.url));
    response.writeHead(200, { 'content-type': type + '; charset=utf-8' }).end(content);
  } catch {
    response.writeHead(500).end();
  }
}).listen(port, '127.0.0.1', () => console.log('Simulator: http://127.0.0.1:' + port));
