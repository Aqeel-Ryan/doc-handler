// Cloud Run services must answer on $PORT or they are marked failed. The worker has no HTTP server, so answer 200 here
// and then start the real worker. Run through tsx (it imports TypeScript).
import http from 'node:http';

const port = Number(process.env.PORT ?? 8080);
http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('marsa-worker ok'); }).listen(port, '0.0.0.0');
await import('../apps/worker/src/main.ts');
