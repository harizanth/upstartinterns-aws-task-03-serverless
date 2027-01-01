// Unit tests with mocked AWS SDK clients (no AWS account needed): node --test
const test = require('node:test');
const assert = require('node:assert');
const { makeHandler } = require('../src/handler');

function mocks(overrides = {}) {
  const calls = { update: [], put: [], email: [] };
  const handler = makeHandler({
    dynamo: {
      update: async (p) => { calls.update.push(p); return { Attributes: { count: 42 } }; },
      put: async (p) => { calls.put.push(p); return {}; },
      ...overrides.dynamo,
    },
    ses: { sendEmail: async (p) => { calls.email.push(p); return {}; }, ...overrides.ses },
    tableName: 'wonderm4chin-app', sender: 'site@example.com', ownerEmail: 'owner@example.com',
  });
  return { handler, calls };
}
const ev = (path, body) => ({ rawPath: path, body: JSON.stringify(body), requestContext: { requestId: 't1' } });

test('like: increments counter atomically', async () => {
  const { handler, calls } = mocks();
  const r = await handler(ev('/api/like', { videoId: 'needle-hollow' }));
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(JSON.parse(r.body).likes, 42);
  assert.strictEqual(calls.update[0].Key.pk, 'VIDEO#needle-hollow');
});

test('like: missing videoId is 400, no DB call', async () => {
  const { handler, calls } = mocks();
  const r = await handler(ev('/api/like', {}));
  assert.strictEqual(r.statusCode, 400);
  assert.strictEqual(calls.update.length, 0);
});

test('contact: saves to DynamoDB then emails owner', async () => {
  const { handler, calls } = mocks();
  const r = await handler(ev('/api/contact', { name: 'Asha', email: 'asha@example.com', message: 'Nice video' }));
  assert.strictEqual(r.statusCode, 201);
  assert.strictEqual(calls.put.length, 1);
  assert.strictEqual(calls.email.length, 1);
});

test('contact: invalid email is 400', async () => {
  const { handler } = mocks();
  const r = await handler(ev('/api/contact', { name: 'Asha', email: 'nope', message: 'hi' }));
  assert.strictEqual(r.statusCode, 400);
});

test('error path: DynamoDB failure returns 500, not a crash', async () => {
  const { handler } = mocks({ dynamo: { update: async () => { throw new Error('throttled'); } } });
  const r = await handler(ev('/api/like', { videoId: 'x' }));
  assert.strictEqual(r.statusCode, 500);
});
