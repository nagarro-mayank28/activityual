#!/usr/bin/env bash
# Builds the five service images and pushes them to Amazon ECR.
#
#   AWS_ACCOUNT_ID=723259098780 ./scripts/push-images.sh            # all services
#   AWS_ACCOUNT_ID=723259098780 ./scripts/push-images.sh tracking-service
#
# Needs: docker, AWS CLI v2 configured (aws configure), ECR repos named activityual/<service>.
set -euo pipefail

: "${AWS_ACCOUNT_ID:?Set AWS_ACCOUNT_ID}"
REGION="${AWS_REGION:-ap-south-1}"
REGISTRY="$AWS_ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com"
TAG="${TAG:-$(git rev-parse --short HEAD 2>/dev/null || echo latest)}"
SERVICES=("${@:-auth-service activity-service tracking-service analytics-service recommendation-service}")
cd "$(dirname "$0")/.."

aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "$REGISTRY"

for service in ${SERVICES[@]}; do
  image="$REGISTRY/activityual/$service"
  echo "==> $service -> $image:$TAG"
  docker build --platform linux/amd64 -t "$image:$TAG" -t "$image:latest" "services/$service"
  docker push "$image:$TAG"
  docker push "$image:latest"
done

echo "✔ pushed tag $TAG (and latest)"
