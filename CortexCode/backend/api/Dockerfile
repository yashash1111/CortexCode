FROM node:20-alpine

# Install OpenSSL and compatibility libraries for Prisma
RUN apk add --no-cache openssl libc6-compat

WORKDIR /app

# Copy package definitions
COPY package*.json ./

# Install dependencies deterministically
RUN npm ci

# Copy source code and Prisma schema
COPY . .

# Generate Prisma client and build TypeScript
RUN npx prisma generate
RUN npm run build
RUN chown -R node:node /app

USER node

EXPOSE 3001

CMD ["npm", "start"]
