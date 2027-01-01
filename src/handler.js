// Serverless flow: API Gateway (HTTP trigger) -> Lambda -> DynamoDB (+ SES notify)
// WonderM4chin Shorts website, continuing Task 01 architecture + Task 02 IAM.

function log(level, msg, fields = {}) {
  console.log(JSON.stringify({ level, msg, ...fields, ts: new Date().toISOString() }));
}

function makeHandler({ dynamo, ses, tableName, sender, ownerEmail }) {
  return async function handler(event) {
    const requestId = event?.requestContext?.requestId || 'local';
    try {
      const route = event?.rawPath || event?.path || '';
      const body = JSON.parse(event?.body || '{}');

      if (route.endsWith('/api/like')) {
        if (!body.videoId || typeof body.videoId !== 'string' || body.videoId.length > 100) {
          return reply(400, { error: 'videoId required' });
        }
        const res = await dynamo.update({
          TableName: tableName,
          Key: { pk: `VIDEO#${body.videoId}`, sk: 'LIKES' },
          UpdateExpression: 'ADD #c :one',
          ExpressionAttributeNames: { '#c': 'count' },
          ExpressionAttributeValues: { ':one': 1 },
          ReturnValues: 'UPDATED_NEW',
        });
        log('info', 'like recorded', { requestId, videoId: body.videoId });
        return reply(200, { videoId: body.videoId, likes: res.Attributes.count });
      }

      if (route.endsWith('/api/contact')) {
        const { name, email, message } = body;
        if (!name || name.length > 100) return reply(400, { error: 'name required (max 100)' });
        if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply(400, { error: 'valid email required' });
        if (!message || message.length > 2000) return reply(400, { error: 'message required (max 2000)' });
        const messageId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        // Save first, then email: a failed email never loses the message.
        await dynamo.put({
          TableName: tableName,
          Item: { pk: `MESSAGE#${messageId}`, sk: 'META', name, email, message, createdAt: new Date().toISOString() },
        });
        await ses.sendEmail({
          Source: sender,
          Destination: { ToAddresses: [ownerEmail] },
          Message: { Subject: { Data: `New contact from ${name}` }, Body: { Text: { Data: `${message}\n\nReply to: ${email}` } } },
        });
        log('info', 'contact saved', { requestId, messageId });
        return reply(201, { messageId });
      }

      return reply(404, { error: 'not found' });
    } catch (err) {
      log('error', 'handler failed', { requestId, error: String(err?.message || err) });
      return reply(500, { error: 'internal error' });
    }
  };
}

function reply(statusCode, obj) {
  return { statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) };
}

// Real AWS wiring (lazy require so unit tests need no AWS SDK installed).
exports.handler = async (event) => {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const { DynamoDBDocumentClient, UpdateCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
  const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const sesClient = new SESClient({});
  const handler = makeHandler({
    dynamo: {
      update: (p) => doc.send(new UpdateCommand(p)),
      put: (p) => doc.send(new PutCommand(p)),
    },
    ses: { sendEmail: (p) => sesClient.send(new SendEmailCommand(p)) },
    tableName: process.env.TABLE_NAME,
    sender: process.env.SES_SENDER,
    ownerEmail: process.env.OWNER_EMAIL,
  });
  return handler(event);
};

exports.makeHandler = makeHandler;
