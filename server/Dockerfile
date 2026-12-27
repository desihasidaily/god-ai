# Render free Docker web service — includes ffmpeg for video rendering
# (Render's native Node runtime has no ffmpeg).
FROM node:20-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg espeak-ng fonts-noto-core ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY src ./src
ENV NODE_ENV=production
# 512MB free instance: Node heap 256MB cap, bachi RAM ffmpeg ke liye.
# --expose-gc se memory guard dabav par GC kar sakta hai.
CMD ["node", "--max-old-space-size=256", "--max-semi-space-size=8", "--expose-gc", "src/index.js"]
