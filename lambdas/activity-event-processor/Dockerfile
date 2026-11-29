# LOCAL Docker Compose image: runs the Lambda handler behind POST /events (see src/local-server.ts).
# On AWS the function is deployed as dist/function.zip (npm run package) instead.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY tsconfig.json ./
COPY src ./src
USER node
EXPOSE 4000
CMD ["npx", "tsx", "src/local-server.ts"]
