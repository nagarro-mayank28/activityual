import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDocumentClient } from './lib/dynamo.js';
import { TokenVerifier } from './lib/token-verifier.js';
import { DynamoRecommendationRepository } from './repositories/recommendation.repository.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const dynamo = createDocumentClient(config.AWS_REGION, config.DYNAMODB_ENDPOINT);

  const verifier = await TokenVerifier.create({
    publicKeyPem: config.JWT_PUBLIC_KEY,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
  });

  const app = await buildApp({
    config,
    recommendations: new DynamoRecommendationRepository(dynamo, config.DYNAMODB_TABLE),
    verifier,
    // Cheap read with the same permission the service already has (dynamodb:GetItem)
    checkDatabase: async () => {
      await dynamo.send(new GetCommand({ TableName: config.DYNAMODB_TABLE, Key: { PK: 'HEALTH', SK: 'HEALTH' } }));
    },
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.HOST, port: config.PORT });
}

main().catch((error) => {
  console.error('recommendation-service failed to start:', error);
  process.exit(1);
});
