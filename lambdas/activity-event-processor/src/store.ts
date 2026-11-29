import { DynamoDBClient, ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { ActivityAnalytics, DayRecord, DayStatus, Recommendation } from './compute.js';

/**
 * Single-table design (table: activityual-analytics, keys PK / SK):
 *
 *   PK               SK                                   Item
 *   USER#<userId>    ACTIVITY#<activityId>#DAY#<date>     one tracked day (projection of the event stream)
 *   USER#<userId>    ANALYTICS#<activityId>               computed streak / consistency  -> Analytics Service
 *   USER#<userId>    RECOMMENDATION#<activityId>          computed suggestions           -> Recommendation Service
 *   EVENT#<eventId>  EVENT                                processed-event marker (TTL 7 days) for idempotency
 *
 * All reads by the two services are a single Query on PK = USER#<userId>.
 */

// DYNAMODB_ENDPOINT is only set locally (DynamoDB Local in Docker Compose); on AWS the default endpoint is used
const endpoint = process.env.DYNAMODB_ENDPOINT;
const client = DynamoDBDocumentClient.from(new DynamoDBClient(endpoint ? { endpoint } : {}), {
  marshallOptions: { removeUndefinedValues: true },
});
const TABLE = process.env.TABLE_NAME ?? 'activityual-analytics';
const EVENT_MARKER_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface ActivityInfo {
  id: string;
  name: string;
  category: string;
  frequency: string;
  daysOfWeek: number[];
  preferredTime: string | null;
}

export async function wasProcessed(eventId: string): Promise<boolean> {
  const res = await client.send(new GetCommand({ TableName: TABLE, Key: { PK: `EVENT#${eventId}`, SK: 'EVENT' } }));
  return !!res.Item;
}

export async function markProcessed(eventId: string): Promise<void> {
  await client.send(
    new PutCommand({
      TableName: TABLE,
      Item: { PK: `EVENT#${eventId}`, SK: 'EVENT', expiresAt: Math.floor(Date.now() / 1000) + EVENT_MARKER_TTL_SECONDS },
    }),
  );
}

/**
 * Stores the day's status only if this event is newer than what we have.
 * EventBridge does not guarantee order, so an older event arriving late must not win.
 * Returns false for a stale event.
 */
export async function saveDay(
  userId: string,
  activityId: string,
  date: string,
  status: DayStatus,
  localTime: string | null,
  occurredAt: string,
): Promise<boolean> {
  try {
    await client.send(
      new PutCommand({
        TableName: TABLE,
        Item: { PK: `USER#${userId}`, SK: `ACTIVITY#${activityId}#DAY#${date}`, date, status, localTime, occurredAt },
        ConditionExpression: 'attribute_not_exists(occurredAt) OR occurredAt < :occurredAt',
        ExpressionAttributeValues: { ':occurredAt': occurredAt },
      }),
    );
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

export async function loadDays(userId: string, activityId: string): Promise<DayRecord[]> {
  const days: DayRecord[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const res = await client.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: { ':pk': `USER#${userId}`, ':prefix': `ACTIVITY#${activityId}#DAY#` },
        ExclusiveStartKey: startKey,
      }),
    );
    for (const item of res.Items ?? []) {
      days.push({ date: item.date as string, status: item.status as DayStatus, localTime: (item.localTime as string) ?? null });
    }
    startKey = res.LastEvaluatedKey;
  } while (startKey);
  return days;
}

export async function saveResults(
  userId: string,
  timezone: string,
  activity: ActivityInfo,
  analytics: ActivityAnalytics,
  recommendations: Recommendation[],
): Promise<void> {
  const updatedAt = new Date().toISOString();
  const common = {
    PK: `USER#${userId}`,
    activityId: activity.id,
    activityName: activity.name,
    category: activity.category,
    frequency: activity.frequency,
    daysOfWeek: activity.daysOfWeek,
    preferredTime: activity.preferredTime,
    timezone,
    updatedAt,
  };
  await Promise.all([
    client.send(new PutCommand({ TableName: TABLE, Item: { ...common, SK: `ANALYTICS#${activity.id}`, ...analytics } })),
    client.send(
      new PutCommand({ TableName: TABLE, Item: { ...common, SK: `RECOMMENDATION#${activity.id}`, recommendations } }),
    ),
  ]);
}
