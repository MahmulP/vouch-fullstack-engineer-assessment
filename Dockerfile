FROM node:24-slim
LABEL app=night-shift-handover
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY src src
COPY public public
COPY data data
USER node
HEALTHCHECK --interval=30s --start-interval=1s --start-period=20s \
  CMD ["node", "-e", "fetch('http://localhost:3000').then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/server.ts"]
