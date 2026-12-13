#!/bin/bash
# Runs ON the EC2 instance (sent by the deploy workflow through AWS SSM).
# Expects IMAGE and AWS_REGION to be set. Pulls the new image, swaps the
# container, and waits for /api/v1/health before reporting success.
#
# One-time setup on the instance (see deploy/AWS_SETUP.md):
#   /etc/campus-mobility.env        DATABASE_URL, DATABASE_SSL, DATABASE_CA_PATH, TOKEN_SECRET, NODE_ENV
#   /opt/campus-mobility/certs/     the RDS CA bundle (global-bundle.pem)
set -euo pipefail

REGISTRY="${IMAGE%%/*}"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"
docker pull "$IMAGE"

docker stop campus-api 2>/dev/null || true
docker rm campus-api 2>/dev/null || true
docker run -d --name campus-api --restart unless-stopped \
  -p 80:3000 \
  --env-file /etc/campus-mobility.env \
  -v /opt/campus-mobility/certs:/certs:ro \
  "$IMAGE"

for i in $(seq 1 30); do
  if curl -fsS http://localhost/api/v1/health >/dev/null; then
    echo "Deployed $IMAGE and healthy"
    docker image prune -af --filter "until=72h" >/dev/null || true
    exit 0
  fi
  sleep 2
done
echo "Container did not become healthy"; docker logs --tail 50 campus-api; exit 1
