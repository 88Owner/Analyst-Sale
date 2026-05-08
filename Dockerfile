# Multi-stage build: sử dụng Node.js để serve static files
FROM node:18-alpine

WORKDIR /app

# Copy toàn bộ files của ứng dụng
COPY . .

# Install http-server - web server đơn giản cho static files
RUN npm install -g http-server

# Expose port 8080
EXPOSE 5173

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:5173/index.html', (r) => {if (r.statusCode !== 200) throw new Error(r.statusCode)})"

# Chạy http-server
CMD ["http-server", ".", "-p", "5173", "-c-1", "--gzip"]
