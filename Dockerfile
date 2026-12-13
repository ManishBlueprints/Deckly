# Dockerfile for local development
FROM node:24.24.0-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4

WORKDIR /app
RUN chown node:node /app
USER node

# Copy package files and install dependencies
COPY --chown=node:node package*.json ./
RUN npm ci

# Copy the rest of the application
COPY --chown=node:node . .

# Expose Vite's default port
EXPOSE 5173

# Run development server with host flag to allow Docker network access
CMD ["npm", "run", "dev", "--", "--host"]
