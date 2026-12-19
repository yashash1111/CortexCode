FROM node:20-alpine

WORKDIR /app

# Copy package definitions
COPY package*.json ./

# Install dependencies deterministically
RUN npm ci

# Copy web source code
COPY . .

# Build Next.js application
RUN npm run build
RUN chown -R node:node /app

USER node

EXPOSE 3000

CMD ["npm", "start"]
