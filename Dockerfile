# ---- Build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- Runtime stage ----
FROM node:20-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Chromium renders invoice PDFs (src/common/pdf/html-to-pdf.ts) — attached to
# invoice emails and downloaded from the back office. Installed from Alpine so
# it works on a sealed on-site server: nothing is downloaded at runtime. The
# CJK font is for Chinese tenant and property names on the document.
RUN apk add --no-cache chromium font-noto font-noto-cjk
ENV CHROMIUM_PATH=/usr/bin/chromium-browser
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Source maps point back at the TypeScript and are not needed at runtime. Left
# out so an image installed on a client's machine carries compiled code only.
RUN find dist -name '*.map' -delete
EXPOSE 3000
# Liveness probe hits the public health endpoint.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/main"]
