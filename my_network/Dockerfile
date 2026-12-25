FROM ghcr.io/home-assistant/base:3.24
RUN apk add --no-cache nodejs tzdata icu-data-full
WORKDIR /app
COPY server.js index.html ./
COPY run.sh /
RUN chmod a+x /run.sh
CMD [ "/run.sh" ]
