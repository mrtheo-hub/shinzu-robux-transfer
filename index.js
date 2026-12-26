import { mkdirSync } from 'node:fs';
import { createRobloxClient } from './src/roblox.js';
import { createTransferServer } from './src/server.js';

const apiKey = process.env.API_KEY ?? '';
const cookie = process.env.ROBLOX_SESSION_COOKIE ?? '';
const senderId = Number(process.env.ROBLOX_SENDER_ID);
const maxRobux = Number(process.env.MAX_ROBUX_PER_TRANSFER ?? 100);
const port = Number(process.env.PORT ?? 8788);

if (!/^[\x21-\x7e]{32,}$/.test(apiKey) || !/^[\x21-\x7e]+$/.test(cookie) ||
    /[;,]/.test(cookie) || cookie.startsWith('.ROBLOSECURITY=') ||
    !Number.isSafeInteger(senderId) || senderId < 1 ||
    !Number.isSafeInteger(maxRobux) || maxRobux < 1 ||
    !Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Check configuration against .env.example. No transfer service was started.');
  process.exit(1);
}

mkdirSync('data', { recursive: true, mode: 0o700 });
const roblox = createRobloxClient({ cookie, senderId });
const { server } = createTransferServer({ apiKey, maxRobux, dbPath: 'data/transfers.sqlite', roblox });
server.listen(port, '127.0.0.1', () => {
  console.log('Shinzu Robux Transfer listening on http://127.0.0.1:' + port);
});
