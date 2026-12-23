# Web server image: Caddy with the Caddyfile and the frontend baked in.
# Build context: the repository root (docker-compose.yml and the GitHub compose file set it).
FROM caddy:2
COPY Caddyfile /etc/caddy/Caddyfile
COPY frontend /srv/frontend
# The list of files with their fingerprints: the app keeps its files on the phone and asks only for this list at a start
# (frontend/service-worker.js). Exercise videos are not kept.
RUN cd /srv/frontend && rm -f Dockerfile \
  && find . -type f ! -path './assets/videos/*' ! -name files.txt -exec sha256sum {} + | sort -k 2 > /tmp/files.txt \
  && mv /tmp/files.txt files.txt
