import { GetCommand, QueryCommand, type DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export interface Recommendation {
  type: 'ADJUST_FREQUENCY' | 'MISSED_PATTERN' | 'BEST_TIME' | 'STREAK' | 'LEVEL_UP';
  priority: 'high' | 'medium' | 'low';
  message: string;
  suggestedTime?: string; // BEST_TIME: can be accepted as the habit's preferred time
}

/** Item written by the activity-event-processor Lambda (SK = RECOMMENDATION#<activityId>). */
export interface RecommendationRecord {
  activityId: string;
  activityName: string;
  category: string;
  updatedAt: string;
  recommendations: Recommendation[];
}

export interface RecommendationRepository {
  listForUser(userId: string): Promise<RecommendationRecord[]>;
  getForActivity(userId: string, activityId: string): Promise<RecommendationRecord | null>;
}

const strip = (item: Record<string, unknown>): RecommendationRecord => {
  const { PK: _pk, SK: _sk, ...rest } = item;
  return rest as unknown as RecommendationRecord;
};

export class DynamoRecommendationRepository implements RecommendationRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  async listForUser(userId: string): Promise<RecommendationRecord[]> {
    const items: RecommendationRecord[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const res = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': `USER#${userId}`, ':prefix': 'RECOMMENDATION#' },
          ExclusiveStartKey: startKey,
        }),
      );
      items.push(...(res.Items ?? []).map(strip));
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return items;
  }

  async getForActivity(userId: string, activityId: string): Promise<RecommendationRecord | null> {
    const res = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { PK: `USER#${userId}`, SK: `RECOMMENDATION#${activityId}` } }),
    );
    return res.Item ? strip(res.Item) : null;
  }
}
