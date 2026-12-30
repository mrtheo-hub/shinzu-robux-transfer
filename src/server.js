import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const hostPattern = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
const keyPattern = /^[A-Za-z0-9_-]{8,100}$/;
const usernamePattern = /^[A-Za-z0-9_]{3,20}$/;
const maxBodyBytes = 4096;
const digest = (text) => createHash('sha256').update(text).digest();

function reply(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });
  res.end(JSON.stringify(body));
}

async function readTransfer(req) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > maxBodyBytes) {
      req.resume();
      return { error: 'body_too_large', status: 413 };
    }
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return { error: 'invalid_json', status: 400 };
  }
  const { username, robux } = data ?? {};
  if (typeof username !== 'string' || !usernamePattern.test(username) ||
      !Number.isSafeInteger(robux) || robux < 1) {
    return { error: 'invalid_transfer', status: 400 };
  }
  return { username: username.toLowerCase(), robux };
}

export function createTransferServer({ apiKey, maxRobux, dbPath, roblox }) {
  const auth = digest('Bearer ' + apiKey);
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS transfers (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        robux INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'unknown',
        reason TEXT DEFAULT 'interrupted',
        transfer_id TEXT,
        created_at TEXT NOT NULL,
        failure_reason INTEGER,
        error_message TEXT
      );
    `);
    const columns = db.prepare('PRAGMA table_info(transfers)').all();
    if (!columns.some((column) => column.name === 'failure_reason')) {
      db.exec('ALTER TABLE transfers ADD COLUMN failure_reason INTEGER');
    }
    if (!columns.some((column) => column.name === 'error_message')) {
      db.exec('ALTER TABLE transfers ADD COLUMN error_message TEXT');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const reserve = db.prepare(`
    INSERT INTO transfers (id, username, robux, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING
  `);
  const get = db.prepare('SELECT * FROM transfers WHERE id = ?');
  const saveId = db.prepare('UPDATE transfers SET transfer_id = ? WHERE id = ?');
  const settle = db.prepare('UPDATE transfers SET status = ?, reason = ?, failure_reason = ?, error_message = ? WHERE id = ?');
  const active = new Set();
  let senderQueue = Promise.resolve();

  function report(res, row, fresh = false) {
    const { failure_reason, error_message, ...record } = row;
    const recipientCredit = record.status === 'action_required' && record.reason === 'parental_approval'
      ? 'pending_approval'
      : 'unverified';
    if (active.has(record.id)) {
      return reply(res, 202, { ...record, status: 'processing', reason: null, recipient_credit: recipientCredit });
    }
    return reply(res, fresh ? 201 : 200, {
      ...record,
      recipient_credit: recipientCredit,
      ...(failure_reason == null ? {} : { failure_reason }),
      ...(error_message == null ? {} : { error_message })
    });
  }

  async function handle(req, res) {
    if (!hostPattern.test(req.headers.host ?? '')) return reply(res, 403, { error: 'forbidden_host' });
    if (req.method === 'GET' && req.url === '/v1/health') return reply(res, 200, { ok: true });
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), auth)) {
      return reply(res, 401, { error: 'unauthorized' });
    }
    if (req.method === 'GET' && req.url === '/v1/sender') {
      const sender = await roblox.checkSender().catch(() => ({ status: 'failed', reason: 'sender_check_failed' }));
      return reply(res, sender.reason === 'sender_check_failed' ? 502 : 200, {
        ...sender, max_robux_per_transfer: maxRobux
      });
    }
    if (req.method === 'GET' && req.url.startsWith('/v1/recipients/')) {
      const username = req.url.slice('/v1/recipients/'.length);
      if (!usernamePattern.test(username)) return reply(res, 400, { error: 'invalid_username' });
      const recipient = await roblox.resolveRecipient(username.toLowerCase()).catch(() => undefined);
      if (recipient === undefined) return reply(res, 502, { error: 'lookup_failed' });
      return recipient ? reply(res, 200, recipient) : reply(res, 404, { error: 'recipient_not_found' });
    }
    const transferRoute = req.url.match(/^\/v1\/transfers\/([A-Za-z0-9_-]{8,100})(\/history)?$/);
    if (req.method === 'GET' && transferRoute) {
      const [, id, historyRoute] = transferRoute;
      const row = get.get(id);
      if (!row) return reply(res, 404, { error: 'not_found' });
      if (!historyRoute) return report(res, row);
      if (row.status !== 'unknown' || active.has(id)) {
        return reply(res, 409, { error: 'transfer_not_unknown' });
      }
      if (!row.transfer_id) return reply(res, 409, { error: 'transfer_id_unavailable' });
      const historyStatus = await roblox.findOutgoingTransfer(row.transfer_id).catch(() => null);
      if (!historyStatus) return reply(res, 502, { error: 'history_unavailable' });
      return reply(res, 200, { transfer_id: row.transfer_id, history_status: historyStatus });
    }
    if (req.method !== 'POST' || req.url !== '/v1/transfers') return reply(res, 404, { error: 'not_found' });
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !keyPattern.test(key)) return reply(res, 400, { error: 'invalid_idempotency_key' });
    if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return reply(res, 415, { error: 'unsupported_content_type' });
    }
    const transfer = await readTransfer(req);
    if (transfer.error) return reply(res, transfer.status, { error: transfer.error });

    const created = transfer.robux <= maxRobux &&
      reserve.run(key, transfer.username, transfer.robux, new Date().toISOString()).changes;
    if (!created) {
      const saved = get.get(key);
      if (!saved) return reply(res, 400, { error: 'invalid_transfer' });
      if (saved.username !== transfer.username || saved.robux !== transfer.robux) {
        return reply(res, 409, { error: 'idempotency_conflict' });
      }
      return report(res, saved);
    }

    active.add(key);
    const previous = senderQueue;
    const { promise, resolve } = Promise.withResolvers();
    senderQueue = promise;
    try {
      await previous;
      let result;
      try {
        result = await roblox.send(transfer, (transferId) => saveId.run(transferId, key));
      } catch {
        result = get.get(key).transfer_id
          ? { status: 'unknown', reason: 'process_unconfirmed' }
          : { status: 'failed', reason: 'preflight_failed' };
      }
      settle.run(result.status, result.reason, result.failureReason ?? null, result.errorMessage ?? null, key);
    } finally {
      active.delete(key);
      resolve();
    }
    return report(res, get.get(key), true);
  }

  const server = createServer({ requestTimeout: 15000 }, (req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) reply(res, 500, { error: 'internal_error' });
      else res.destroy();
    });
  });
  return { server, closeStore: () => db.close() };
}
