FROM node:22-alpine

# Application root
WORKDIR /app

# Server dependencies (separate layer for caching)
COPY server/package*.json ./server/
RUN cd server && npm install

# Server sources
COPY server/ ./server/

# Frontend: install dependencies and build the production bundle
COPY frontend ./frontend
RUN cd frontend && npm install && npm run build

# Default HTTP port
EXPOSE 3000

# Start the API/MCP server
WORKDIR /app/server
CMD ["node", "index.js"]