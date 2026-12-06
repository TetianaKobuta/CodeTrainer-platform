FROM node:22-alpine AS build
WORKDIR /app
COPY frontend/myapp/package.json frontend/myapp/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/myapp/ .
# "/" означає: API на тій самій адресі, що й сайт (nginx передає /api бекенду)
ENV REACT_APP_API_URL=/
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/local/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/build /usr/share/nginx/html
