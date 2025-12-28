FROM node:18-alpine

WORKDIR /app

# Copia package.json e instala dependências
COPY package*.json ./
RUN npm ci --only=production

# Copia código fonte
COPY . .

# Porta do dispatcher
EXPOSE 3000

# Comando para iniciar
CMD ["npm", "start"]

