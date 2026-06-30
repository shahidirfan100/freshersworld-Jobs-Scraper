FROM apify/actor-node:22

WORKDIR /home/myuser

COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . ./

ENV APIFY_LOG_LEVEL=INFO

CMD ["npm", "start", "--silent"]
