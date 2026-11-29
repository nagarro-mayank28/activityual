import { GetCommand, QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

/** Item written by the activity-event-processor Lambda (SK = ANALYTICS#<activityId>). */
export interface AnalyticsRecord {
  activityId: string;
  activityName: string;
  category: string;
  frequency: string;
  daysOfWeek: number[];
  preferredTime: string | null;
  timezone: string;
  updatedAt: string;
  currentStreak: number;
  longestStreak: number;
  consistencyRate: number | null;
  windowDays: number;
  scheduledDays: number;
  completedDays: number;
  missedDays: number;
  totalCompleted: number;
  totalMissed: number;
  lastCompletedDate: string | null;
  mostMissedWeekday: number | null;
  bestTime: string | null;
}

export interface AnalyticsRepository {
  listForUser(userId: string): Promise<AnalyticsRecord[]>;
  getForActivity(userId: string, activityId: string): Promise<AnalyticsRecord | null>;
}

const strip = (item: Record<string, unknown>): AnalyticsRecord => {
  const { PK: _pk, SK: _sk, ...rest } = item;
  return rest as unknown as AnalyticsRecord;
};

export class DynamoAnalyticsRepository implements AnalyticsRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  async listForUser(userId: string): Promise<AnalyticsRecord[]> {
    const items: AnalyticsRecord[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': `USER#${userId}`, ':prefix': 'ANALYTICS#' },
          ExclusiveStartKey: startKey,
        }),
      );
      items.push(...(res.Items ?? []).map(strip));
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return items;
  }

  async getForActivity(userId: string, activityId: string): Promise<AnalyticsRecord | null> {
    const res = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { PK: `USER#${userId}`, SK: `ANALYTICS#${activityId}` } }),
    );
    return res.Item ? strip(res.Item) : null;
  }
}
