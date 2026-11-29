# Builds the static SvelteKit site and serves it with nginx (local Docker Compose).
# On AWS the same `build/` folder is uploaded to S3.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY . .
# The browser calls the services on the host's published ports
ARG VITE_AUTH_URL=http://localhost:3001
ARG VITE_ACTIVITY_URL=http://localhost:3002
ARG VITE_TRACKING_URL=http://localhost:3003
ARG VITE_ANALYTICS_URL=http://localhost:3004
ARG VITE_RECOMMENDATION_URL=http://localhost:3005
ENV VITE_AUTH_URL=$VITE_AUTH_URL VITE_ACTIVITY_URL=$VITE_ACTIVITY_URL VITE_TRACKING_URL=$VITE_TRACKING_URL \
    VITE_ANALYTICS_URL=$VITE_ANALYTICS_URL VITE_RECOMMENDATION_URL=$VITE_RECOMMENDATION_URL
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/build /usr/share/nginx/html
EXPOSE 80
