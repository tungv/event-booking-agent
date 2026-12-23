# Design mode in a container. Only building the image needs a network:
#
#   docker build -f design/Dockerfile -t doorlist-design .
#   docker run --rm -p 3000:3000 doorlist-design
#
# With `--network none` it runs too, for an agent and a browser inside it.
FROM node:24-slim
RUN npm install --global bun@1.4.2
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
EXPOSE 3000
CMD ["bun", "run", "design"]
