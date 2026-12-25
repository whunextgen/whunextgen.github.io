# 正则自建服务镜像（中心 NAS，DS1825+ 是 x86_64）。在仓库根目录构建：
#   docker build -f deploy/nas/Dockerfile -t zhengze-app:<版本> .
# 第一段装依赖、构建前端和服务；第二段只留运行要的文件，不带源码和 node_modules
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json ./
COPY web/package.json web/package-lock.json ./web/
COPY server/package.json server/package-lock.json ./server/
RUN cd web && npm ci --no-audit --no-fund && cd ../server && npm ci --no-audit --no-fund
COPY web ./web
COPY worker/src ./worker/src
COPY server ./server
COPY scripts/migrate.mjs scripts/hr-tokrouter-core.mjs scripts/hr-tokrouter-core.d.mts ./scripts/
RUN cd web && npm run build && cd ../server && node build.mjs

FROM node:22-bookworm-slim
ENV NODE_ENV=production TZ=Asia/Shanghai PORT=8787 WEB_DIST=/app/web MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /src/server/dist/ ./
COPY --from=build /src/web/dist/ ./web/
COPY supabase/migrations/ ./migrations/
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/_live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# 新对象区限到 4 MB：真正在用的只有十几 MB，不限时 Node 会占着两三百 MB 不还。总量不设上限，免得导出表格、收文件时撑崩
CMD ["node", "--max-semi-space-size=4", "--enable-source-maps", "server.mjs"]
