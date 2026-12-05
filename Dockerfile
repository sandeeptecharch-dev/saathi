# Saathi demo for Google Cloud Run (or any container host).
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
COPY gemini-tools.json ./
ENV NODE_ENV=production
# Cloud Run sets PORT; the app listens on it.
CMD ["node", "src/server.js"]
