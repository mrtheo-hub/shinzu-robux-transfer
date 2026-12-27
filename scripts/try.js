import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRobloxClient } from '../src/roblox.js';
import { createTransferServer } from '../src/server.js';

const responses = {
  sent: {},
  verification: { verification: true },
  approval: { ampRecourseActions: ['ParentConsentRecourse'] },
  unknown: null,
  refused: { failureReason: 19 }
};
const scenario = process.argv[2] ?? 'sent';
if (!Object.hasOwn(responses, scenario)) {
  console.error('Usage: npm run try -- sent|verification|approval|unknown|refused');
  process.exit(1);
}
const apiKey = 'example-key-for-in-memory-demo-only';
let submissions = 0;
const roblox = createRobloxClient({
  cookie: 'demo-session',
  senderId: 101,
  async fetchImpl(url) {
    const endpoint = new URL(url).pathname;
    if (endpoint.endsWith('/authenticated')) return Response.json({ id: 101, name: 'Demo_Sender' });
    if (endpoint.endsWith('/usernames/users')) return Response.json({ data: [{ id: 102, name: 'Example_User' }] });
    if (endpoint.endsWith('/initiate-transfer')) return Response.json({ transferRequestId: 'RXT-demo' });
    assert.ok(endpoint.endsWith('/process-transfer/RXT-demo'));
    submissions += 1;
    const body = responses[scenario];
    if (body === null) throw new Error('Simulated lost response');
    if (body.verification) return Response.json({}, { status: 403, headers: { 'rblx-challenge-id': 'demo' } });
    return Response.json(body, { status: scenario === 'refused' ? 400 : 200 });
  }
});
const { server, closeStore } = createTransferServer({ apiKey, maxRobux: 100, dbPath: ':memory:', roblox });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port + '/v1/transfers';
const request = {
  method: 'POST',
  headers: {
    authorization: 'Bearer ' + apiKey,
    'content-type': 'application/json',
    'idempotency-key': 'example-transfer-01'
  },
  body: JSON.stringify({ username: 'Example_User', robux: 25 })
};
try {
  const first = await fetch(url, request);
  const replay = await fetch(url, request);
  const result = await first.json();
  assert.equal(first.status, 201);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), result);
  assert.equal(submissions, 1);
  const expected = { sent: 'sent', verification: 'action_required', approval: 'action_required', unknown: 'unknown', refused: 'failed' };
  assert.equal(result.status, expected[scenario]);
  console.log(JSON.stringify({ scenario, created_http: first.status, replay_http: replay.status, submissions, result }, null, 2));
} finally {
  await new Promise((resolve) => server.close(resolve));
  closeStore();
}
