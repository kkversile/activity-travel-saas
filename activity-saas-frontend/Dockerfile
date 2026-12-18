FROM node:22-alpine AS build
WORKDIR /app/activity-saas-frontend
COPY activity-saas-frontend/package*.json ./
RUN npm ci
COPY activity-saas-frontend/ ./
COPY activity-saas-backend/src/common/ /app/activity-saas-backend/src/common/
COPY activity-saas-backend/src/activity-ai/ /app/activity-saas-backend/src/activity-ai/
ENV VITE_BASE_PATH=/ VITE_API_BASE_URL=/api
RUN npm run build

FROM nginx:1.27-alpine
COPY activity-saas-frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/activity-saas-frontend/dist /usr/share/nginx/html
EXPOSE 80
