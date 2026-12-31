import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createRobloxClient } from '../src/roblox.js';
import { createTransferServer } from '../src/server.js';

const apiKey = 'test-only-key-not-for-production';
const id = 'example-transfer-01';
const payload = { username: 'Example_User', robux: 25 };
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });

function initiateTransfer(headers) {
  return headers['x-csrf-token']
    ? json({ transferRequestId: 'RXT-fixture' })
    : json({ errors: [{ message: 'Token Validation Failed' }] }, 403, { 'x-csrf-token': 'fixture-csrf' });
}

async function start(dbPath, processTransfer, initiate = initiateTransfer, readHistory) {
  const calls = [];
  const roblox = createRobloxClient({
    cookie: 'fixture-session',
    senderId: 101,
    async fetchImpl(url, { method, headers, body, redirect }) {
      assert.equal(redirect, 'error');
      calls.push(url);
      if (url.endsWith('/authenticated')) return json({ id: 101 });
      if (url.endsWith('/usernames/users')) {
        assert.equal(headers.cookie, undefined);
        assert.deepEqual(JSON.parse(body).usernames, ['example_user']);
        return json({ data: [{ id: 102, name: 'Example_User' }] });
      }
      if (url.endsWith('/initiate-transfer')) {
        assert.deepEqual(JSON.parse(body), { transferOrigin: 1, recipientId: 102 });
        return initiate(headers);
      }
      if (url.startsWith('https://apis.roblox.com/transaction-records/')) {
        const page = new URL(url);
        assert.equal(method, 'GET');
        assert.equal(body, undefined);
        assert.equal(headers.cookie, '.ROBLOSECURITY=fixture-session');
        assert.equal(headers['x-csrf-token'], undefined);
        assert.equal(page.pathname, '/transaction-records/v1/users/101/transactions');
        assert.equal(page.searchParams.get('transactionType'), 'CurrencyTransfer');
        assert.equal(page.searchParams.get('itemPricingType'), 'PaidAndLimited');
        assert.equal(page.searchParams.get('limit'), '100');
        assert.ok(readHistory, 'unexpected request to Roblox history');
        return readHistory(page.searchParams.get('cursor'));
      }
      assert.ok(url.endsWith('/process-transfer/RXT-fixture'));
      assert.deepEqual(JSON.parse(body), { robuxAmount: 25 });
      return processTransfer();
    }
  });
  const { server, closeStore } = createTransferServer({ apiKey, maxRobux: 100, dbPath, roblox });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const auth = { authorization: 'Bearer ' + apiKey };
  return {
    calls,
    post: (body = payload, key = id) => fetch(url + '/v1/transfers', {
      method: 'POST',
      headers: { ...auth, 'idempotency-key': key, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }),
    get: (key = id) => fetch(url + '/v1/transfers/' + key, { headers: auth }),
    history: (key = id, headers = auth) => fetch(url + '/v1/transfers/' + key + '/history', { headers }),
    checkSender: () => fetch(url + '/v1/sender', { headers: auth }),
    resolve: (username) => fetch(url + '/v1/recipients/' + username, { headers: auth }),
    unauthed: () => fetch(url + '/v1/transfers/' + id),
    async close() {
      await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      closeStore();
    }
  };
}

test('checks sender and recipient without initiating a transfer', async (t) => {
  const gateway = await start(':memory:', () => assert.fail('preflight attempted a transfer'));
  t.after(() => gateway.close());
  assert.deepEqual(await (await gateway.checkSender()).json(), {
    status: 'session_valid', id: 101, username: null, max_robux_per_transfer: 100
  });
  assert.deepEqual(await (await gateway.resolve('Example_User')).json(), {
    id: 102, username: 'Example_User', display_name: null
  });
  assert.equal((await gateway.resolve('invalid%20user')).status, 400);
  assert.equal(gateway.calls.length, 2);
  assert.ok(gateway.calls.every((url) => !url.includes('/robux-transfer/')));
});

const historyEntry = (transferRequestId, senderTargetId, amount) => ({
  details: { transferRequestId, senderTargetId },
  currency: { amount }
});

test('looks up an unknown transfer by its saved ID across history pages without changing the record', async (t) => {
  const pages = [];
  const gateway = await start(':memory:', () => json({}, 503), undefined, (cursor) => {
    pages.push(cursor);
    if (!cursor) {
      return json({
        data: [historyEntry('fixture', 102, -25), historyEntry('fixture', 101, 25)],
        nextPageCursor: 'page/+2'
      });
    }
    return json({ data: [historyEntry('fixture', '101', -25)] });
  });
  t.after(() => gateway.close());

  const saved = await (await gateway.post()).json();
  assert.equal(saved.status, 'unknown');
  assert.equal((await gateway.history(id, {})).status, 401);
  const history = await gateway.history();
  assert.equal(history.status, 200);
  assert.deepEqual(await history.json(), { transfer_id: 'RXT-fixture', history_status: 'outgoing_found' });
  assert.deepEqual(pages, [null, 'page/+2']);
  assert.deepEqual(await (await gateway.get()).json(), saved);
  assert.deepEqual(await (await gateway.post()).json(), saved);
  assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
});

for (const [name, response, httpStatus, expected] of [
  ['no outgoing match', () => json({ data: [
    historyEntry('fixture', 102, -25), historyEntry('fixture', 101, 25), historyEntry('fixture-other', 101, -25)
  ] }), 200, 'not_found'],
  ['cursor loop', () => json({ data: [], nextPageCursor: 'same' }), 200, 'inconclusive'],
  ['page limit', (cursor) => json({ data: [], nextPageCursor: String(Number(cursor) + 1) }), 200, 'inconclusive'],
  ['upstream history failure', () => json({}, 503), 502, 'history_unavailable']
]) {
  test(`unknown transfer history handles ${name}`, async (t) => {
    const gateway = await start(':memory:', () => json({}, 503), undefined, response);
    t.after(() => gateway.close());
    const saved = await (await gateway.post()).json();

    const history = await gateway.history();
    assert.equal(history.status, httpStatus);
    const result = await history.json();
    assert.equal(result.history_status ?? result.error, expected);
    assert.deepEqual(await (await gateway.get()).json(), saved);
    assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
    if (name === 'page limit') {
      assert.equal(gateway.calls.filter((url) => url.includes('/transaction-records/')).length, 10);
    }
  });
}

test('history rejects missing or settled records before calling Roblox', async (t) => {
  const gateway = await start(':memory:', () => json({}));
  t.after(() => gateway.close());
  assert.equal((await gateway.history()).status, 404);
  assert.equal(gateway.calls.length, 0);
  assert.equal((await gateway.post()).status, 201);
  const before = gateway.calls.length;
  const history = await gateway.history();
  assert.equal(history.status, 409);
  assert.deepEqual(await history.json(), { error: 'transfer_not_unknown' });
  assert.equal(gateway.calls.length, before);
});

test('an interrupted transfer without an ID cannot query Roblox history', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'shinzu-history-test-'));
  const path = join(dir, 'transfers.sqlite');
  const gateway = await start(path, () => assert.fail('history attempted a transfer'));
  t.after(async () => {
    await gateway.close();
    await rm(dir, { recursive: true, force: true });
  });
  const journal = new DatabaseSync(path);
  try {
    journal.prepare('INSERT INTO transfers (id, username, robux, created_at) VALUES (?, ?, ?, ?)')
      .run(id, 'example_user', 25, new Date().toISOString());
  } finally {
    journal.close();
  }

  const history = await gateway.history();
  assert.equal(history.status, 409);
  assert.deepEqual(await history.json(), { error: 'transfer_id_unavailable' });
  assert.equal(gateway.calls.length, 0);
});

test('submits once and reuses the saved result after a restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'shinzu-transfer-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'transfers.sqlite');
  const first = await start(dbPath, () => json({}));
  try {
    assert.equal((await first.unauthed()).status, 401);
    assert.equal((await first.post({ ...payload, robux: 101 })).status, 400);
    assert.equal(first.calls.length, 0);
    const response = await first.post();
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.status, 'sent');
    assert.equal(result.recipient_credit, 'unverified');
    assert.equal(first.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
  } finally {
    await first.close();
  }
  const restarted = await start(dbPath, () => assert.fail('replay attempted a transfer'));
  try {
    const saved = await (await restarted.get()).json();
    assert.equal(saved.transfer_id, 'RXT-fixture');
    assert.equal(saved.recipient_credit, 'unverified');
    assert.equal((await restarted.post()).status, 200);
    assert.equal((await restarted.post({ ...payload, robux: 26 })).status, 409);
    assert.equal(restarted.calls.length, 0);
  } finally {
    await restarted.close();
  }
});

test('concurrent requests for the same transfer submit once', async (t) => {
  const { promise: entered, resolve: enter } = Promise.withResolvers();
  const { promise: processResult, resolve: finish } = Promise.withResolvers();
  const gateway = await start(':memory:', () => { enter(); return processResult; });
  t.after(() => gateway.close());
  const first = gateway.post();
  try {
    await Promise.race([entered, first.then(() => assert.fail('request finished before submission'))]);
    const duplicate = await gateway.post();
    assert.equal(duplicate.status, 202);
    assert.equal((await duplicate.json()).status, 'processing');
  } finally {
    finish(json({}));
  }
  assert.equal((await first).status, 201);
  assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
});

test('different keys queue on the same sender until the first submission settles', async (t) => {
  const { promise: entered, resolve: enter } = Promise.withResolvers();
  const { promise: firstResult, resolve: finish } = Promise.withResolvers();
  let submissions = 0;
  const gateway = await start(':memory:', () => {
    submissions++;
    enter();
    return submissions === 1 ? firstResult : json({});
  });
  t.after(() => gateway.close());

  const first = gateway.post();
  const nextKey = 'example-transfer-02';
  let next;
  try {
    await Promise.race([entered, first.then(() => assert.fail('request finished before submission'))]);
    const callsBeforeQueue = gateway.calls.length;
    next = gateway.post(payload, nextKey);
    const deadline = Date.now() + 5000;
    let queued = await gateway.get(nextKey);
    while (queued.status === 404 && Date.now() < deadline) {
      await delay(10);
      queued = await gateway.get(nextKey);
    }
    assert.equal(queued.status, 202);
    const record = await queued.json();
    assert.equal(record.status, 'processing');
    assert.equal(record.transfer_id, null);
    assert.equal((await gateway.post(payload, nextKey)).status, 202);
    assert.equal(gateway.calls.length, callsBeforeQueue);
  } finally {
    finish(json({}, 503));
  }

  assert.equal((await (await first).json()).status, 'unknown');
  assert.equal((await (await next).json()).status, 'sent');
  assert.equal(submissions, 2);
});

test('initiation retries a 403 with a nonempty errors body and a fresh CSRF token', async (t) => {
  const token = 'fixture-csrf';
  const gateway = await start(':memory:', () => json({}), (headers) => {
    if (headers['x-csrf-token'] === undefined) {
      return json({ errors: [{ message: 'Mock refusal text' }], detail: 'fixture' }, 403, {
        'x-csrf-token': token
      });
    }
    assert.equal(headers['x-csrf-token'], token);
    return json({ transferRequestId: 'RXT-fixture' });
  });
  t.after(() => gateway.close());

  const result = await (await gateway.post()).json();
  assert.equal(result.status, 'sent');
  assert.equal(result.transfer_id, 'RXT-fixture');
  assert.equal(gateway.calls.filter((url) => url.endsWith('/initiate-transfer')).length, 2);
  assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
});

test('initiation stops after one CSRF retry when the next 403 offers another token', async (t) => {
  const gateway = await start(':memory:', () => assert.fail('refusal attempted a transfer'), (headers) =>
    json({ errors: [] }, 403, {
      'x-csrf-token': headers['x-csrf-token'] === undefined ? 'fixture-first' : 'fixture-second'
    }));
  t.after(() => gateway.close());

  const result = await (await gateway.post()).json();
  assert.equal(result.reason, 'initiate_refused');
  assert.equal(result.transfer_id, null);
  assert.equal(gateway.calls.filter((url) => url.endsWith('/initiate-transfer')).length, 2);
  assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 0);
});

test('initiation refuses to retry with an invalid CSRF token', async (t) => {
  for (const [label, token] of [
    ['contains whitespace', 'fixture csrf'],
    ['exceeds 4096 characters', 'x'.repeat(4097)]
  ]) {
    await t.test(label, async (subtest) => {
      const gateway = await start(':memory:', () => assert.fail('refusal attempted a transfer'), () =>
        json({ errors: [{ message: 'Mock refusal text' }] }, 403, { 'x-csrf-token': token }));
      subtest.after(() => gateway.close());

      const result = await (await gateway.post()).json();
      assert.equal(result.reason, 'initiate_refused');
      assert.equal(result.transfer_id, null);
      assert.equal(gateway.calls.filter((url) => url.endsWith('/initiate-transfer')).length, 1);
      assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 0);
    });
  }
});

test('initiation approval takes precedence over CSRF refresh', async (t) => {
  const gateway = await start(':memory:', () => assert.fail('approval attempted a transfer'), () =>
    json({ ampRecourseActions: ['ParentConsentRecourse'] }, 403, { 'x-csrf-token': 'fixture-csrf' }));
  t.after(() => gateway.close());

  const result = await (await gateway.post()).json();
  assert.equal(result.status, 'action_required');
  assert.equal(result.reason, 'parental_approval');
  assert.equal(result.transfer_id, null);
  assert.equal(result.recipient_credit, 'pending_approval');
  assert.equal(gateway.calls.filter((url) => url.endsWith('/initiate-transfer')).length, 1);
  assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 0);
});

test('empty process success records submission with unverified recipient credit', async (t) => {
  const gateway = await start(':memory:', () => json({}));
  t.after(() => gateway.close());

  const result = await (await gateway.post()).json();
  assert.equal(result.status, 'sent');
  assert.equal(result.recipient_credit, 'unverified');
  assert.equal(Object.hasOwn(result, 'failure_reason'), false);
  assert.equal(Object.hasOwn(result, 'error_message'), false);
  const saved = await (await gateway.get()).json();
  assert.equal(saved.status, 'sent');
  assert.equal(saved.recipient_credit, 'unverified');
  assert.equal(gateway.calls.filter((url) => url.endsWith('/initiate-transfer')).length, 2);
  assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
});

test('stores sanitized Roblox refusal details for lookup, replay, and restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'shinzu-diagnostics-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'transfers.sqlite');
  const first = await start(dbPath, () => json({
    failureReason: '19',
    errorMessage: '  Roblox refused\r\nthis\u202etransfer. <b>Check details</b> ' +
      '.ROBLOSECURITY=fixture-session fixture-csrf-long-secret fixture-csrf ' +
      'Authorization: Bearer private-value ' + 'x'.repeat(400)
  }, 403, { 'x-csrf-token': 'fixture-csrf-long-secret' }));
  let saved;
  try {
    saved = await (await first.post()).json();
    assert.equal(saved.status, 'failed');
    assert.equal(saved.reason, 'process_refused');
    assert.equal(saved.failure_reason, 19);
    assert.match(saved.error_message, /^Roblox refused this transfer\./);
    assert.doesNotMatch(saved.error_message, /[\p{Cc}\p{Cf}<>]|fixture-session|fixture-csrf|long-secret|private-value/u);
    assert.equal(saved.error_message.length, 200);
    assert.deepEqual(await (await first.get()).json(), saved);
    assert.deepEqual(await (await first.post()).json(), saved);
    assert.equal(first.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
  } finally {
    await first.close();
  }

  const restarted = await start(dbPath, () => assert.fail('diagnostics replay attempted a transfer'));
  try {
    assert.deepEqual(await (await restarted.get()).json(), saved);
    assert.deepEqual(await (await restarted.post()).json(), saved);
    assert.equal(restarted.calls.length, 0);
  } finally {
    await restarted.close();
  }
});

test('includes upstream diagnostics on an initiation refusal', async (t) => {
  const gateway = await start(':memory:', () => assert.fail('initiation refused'), () =>
    json({ failureReason: 6, errorMessage: '  Roblox refused initiation.  ' }, 400));
  t.after(() => gateway.close());
  const result = await (await gateway.post()).json();
  assert.equal(result.status, 'failed');
  assert.equal(result.reason, 'initiate_refused');
  assert.equal(result.failure_reason, 6);
  assert.equal(result.error_message, 'Roblox refused initiation.');
  assert.deepEqual(await (await gateway.get()).json(), result);
});

test('keeps an ambiguous result unknown and ignores non-integer upstream codes', async (t) => {
  const gateway = await start(':memory:', () => json({
    failureReason: '1e2',
    errors: [{ message: ' Status\tcould not be checked. ' }]
  }, 503));
  t.after(() => gateway.close());
  const saved = await (await gateway.post()).json();
  assert.equal(saved.status, 'unknown');
  assert.equal(saved.reason, 'process_unconfirmed');
  assert.equal(Object.hasOwn(saved, 'failure_reason'), false);
  assert.equal(saved.error_message, 'Status could not be checked.');
  assert.deepEqual(await (await gateway.get()).json(), saved);
});

test('omits untrusted message text in a verification challenge', async (t) => {
  const gateway = await start(':memory:', () =>
    json({ failureReason: 13, errorMessage: 'Mock challenge data' }, 403, {
      'rblx-challenge-id': 'fixture', 'x-csrf-token': 'changed'
    }));
  t.after(() => gateway.close());
  const result = await (await gateway.post()).json();
  assert.equal(result.reason, 'verification_required');
  assert.equal(result.failure_reason, 13);
  assert.equal(Object.hasOwn(result, 'error_message'), false);
});

test('migrates a legacy journal and replays existing records without diagnostics', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'shinzu-legacy-journal-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'transfers.sqlite');
  const legacy = {
    id, username: 'example_user', robux: 25, status: 'sent', reason: null, transfer_id: 'RXT-legacy',
    created_at: '2026-12-27T12:00:00.000Z'
  };
  const journal = new DatabaseSync(dbPath);
  try {
    journal.exec(`
      CREATE TABLE transfers (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        robux INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'unknown',
        reason TEXT DEFAULT 'interrupted',
        transfer_id TEXT,
        created_at TEXT NOT NULL
      )
    `);
    journal.prepare('INSERT INTO transfers VALUES (?, ?, ?, ?, ?, ?, ?)').run(...Object.values(legacy));
  } finally {
    journal.close();
  }

  const gateway = await start(dbPath, () => json({ failureReason: 6, errorMessage: 'Mock refusal' }, 400));
  try {
    const expected = { ...legacy, recipient_credit: 'unverified' };
    assert.deepEqual(await (await gateway.get()).json(), expected);
    assert.deepEqual(await (await gateway.post()).json(), expected);
    assert.equal(gateway.calls.length, 0);
    const next = await (await gateway.post(payload, 'example-transfer-02')).json();
    assert.equal(next.failure_reason, 6);
    assert.equal(next.error_message, 'Mock refusal');
  } finally {
    await gateway.close();
  }
});

const scenarios = [
  ['verification takes precedence over CSRF refresh', 'action_required', 'verification_required', () =>
    json({}, 403, { 'rblx-challenge-id': 'fixture', 'x-csrf-token': 'changed' })],
  ['parental approval is pending', 'action_required', 'parental_approval', () =>
    json({ ampRecourseActions: ['ParentConsentRecourse'] }, 400)],
  ['process approval takes precedence over CSRF refresh', 'action_required', 'parental_approval', () =>
    json({ ampRecourseActions: ['ParentConsentRecourse'] }, 403, { 'x-csrf-token': 'changed' })],
  ['upstream 5xx is ambiguous', 'unknown', 'process_unconfirmed', () => json({}, 503)],
  ['malformed success is ambiguous', 'unknown', 'process_unconfirmed', () => new Response('unrecognized')],
  ['lost process response is ambiguous', 'unknown', 'process_unconfirmed', () => { throw new Error('timeout'); }],
  ['success HTTP status with an error message is ambiguous', 'unknown', 'process_unconfirmed', () =>
    json({ errorMessage: 'Transfer could not be confirmed' })],
  ['success HTTP status with an error list is ambiguous', 'unknown', 'process_unconfirmed', () =>
    json({ errors: [{ message: 'Transfer could not be confirmed' }] })],
  ['explicit refusal with a new CSRF token is never replayed', 'failed', 'process_refused', () =>
    json({ failureReason: 19 }, 403, { 'x-csrf-token': 'changed' })],
  ['explicit refusal is recorded', 'failed', 'process_refused', () => json({ failureReason: 19 }, 400)]
];

for (const [name, status, reason, processTransfer] of scenarios) {
  test(name, async (t) => {
    const gateway = await start(':memory:', processTransfer);
    t.after(() => gateway.close());
    const result = await (await gateway.post()).json();
    assert.equal(result.status, status);
    assert.equal(result.reason, reason);
    assert.equal(result.transfer_id, 'RXT-fixture');
    assert.equal(result.recipient_credit, reason === 'parental_approval' ? 'pending_approval' : 'unverified');
    assert.equal((await (await gateway.post()).json()).status, status);
    assert.equal(gateway.calls.filter((url) => url.includes('/process-transfer/')).length, 1);
  });
}
