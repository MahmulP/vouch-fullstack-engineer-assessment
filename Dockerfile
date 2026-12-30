FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY src src
COPY public public
COPY data data
USER node
CMD ["node", "src/server.ts"]
