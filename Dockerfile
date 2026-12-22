FROM node:20-alpine

WORKDIR /app

# Instalar dependencias primero para aprovechar la caché de Docker
COPY web/package*.json ./
RUN npm install --omit=dev

# Copiar código fuente de la aplicación web
COPY web/ ./

EXPOSE 3000

CMD ["node", "server.js"]
