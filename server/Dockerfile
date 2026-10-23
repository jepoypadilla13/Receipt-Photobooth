FROM node:20-bookworm-slim

WORKDIR /app

# sharp ships prebuilt binaries for linux/amd64 + linux/arm64 on Debian, so
# no native build deps needed. (Alpine would force a libvips compile.)

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# Persisted at runtime via a bind mount or named volume.
RUN mkdir -p uploads

ENV NODE_ENV=production
ENV PORT=3005
EXPOSE 3005

CMD ["node", "index.js"]
