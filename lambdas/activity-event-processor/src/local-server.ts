/**
 * LOCAL ONLY (Docker Compose): runs the same Lambda handler behind a tiny HTTP endpoint,
 * standing in for "EventBridge rule -> Lambda". The tracking service POSTs EventBridge-shaped
 * envelopes to /events when EVENT_BUS_MODE=http. Also creates the DynamoDB Local table on start.
 *
 * Not part of the AWS deployment - there EventBridge invokes `handler` directly.
 */
import { createServer } from 'node:http';
import { CreateTableCommand, DescribeTableCommand, DynamoDBClient, ResourceNotFoundException } from '@aws-sdk/client-dynamodb';
import { handler } from './handler.js';

const PORT = Number(process.env.PORT ?? 4000);
const TABLE = process.env.TABLE_NAME ?? 'activityual-analytics';
const endpoint = process.env.DYNAMODB_ENDPOINT;

async function ensureTable(): Promise<void> {
  const ddb = new DynamoDBClient(endpoint ? { endpoint } : {});
  for (let attempt = 1; attempt <= 30; attempt++) {
    try {
      await ddb.send(new DescribeTableCommand({ TableName: TABLE }));
      console.log(`table ${TABLE} ready`);
      return;
    } catch (error) {
      if (error instanceof ResourceNotFoundException) {
        await ddb.send(
          new CreateTableCommand({
            TableName: TABLE,
            BillingMode: 'PAY_PER_REQUEST',
            AttributeDefinitions: [
              { AttributeName: 'PK', AttributeType: 'S' },
              { AttributeName: 'SK', AttributeType: 'S' },
            ],
            KeySchema: [
              { AttributeName: 'PK', KeyType: 'HASH' },
              { AttributeName: 'SK', KeyType: 'RANGE' },
            ],
          }),
        );
        console.log(`table ${TABLE} created`);
        return;
      }
      console.log(`waiting for DynamoDB (${attempt}/30)…`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error('DynamoDB not reachable');
}

await ensureTable();

createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
    return;
  }
  if (req.method !== 'POST' || req.url !== '/events') {
    res.writeHead(404).end();
    return;
  }
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', async () => {
    try {
      const result = await handler(JSON.parse(body));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', msg: 'event processing failed', error: (error as Error).message }));
      res.writeHead(500, { 'content-type': 'application/json' }).end('{"status":"failed"}');
    }
  });
}).listen(PORT, () => console.log(`local event processor listening on :${PORT}/events`));
