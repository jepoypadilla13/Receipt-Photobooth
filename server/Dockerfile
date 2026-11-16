FROM node:20-bookworm-slim

WORKDIR /app

# sharp ships prebuilt binaries for linux/amd64 + linux/arm64 on Debian, so
# no native build deps needed. (Alpine would force a libvips compile.)
# libusb-1.0-0 is needed at runtime for the `usb` npm package even on hosts
# without a physical printer — the module tries to initialize on require.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libusb-1.0-0 fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# Persisted at runtime via a bind mount or named volume.
RUN mkdir -p uploads

ENV NODE_ENV=production
ENV PORT=3005
EXPOSE 3005

CMD ["node", "index.js"]
