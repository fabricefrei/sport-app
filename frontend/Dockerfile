# Web server image: Caddy with the Caddyfile and the frontend baked in.
# Build context: the repository root (docker-compose.yml and the GitHub compose file set it).
FROM caddy:2
COPY Caddyfile /etc/caddy/Caddyfile
COPY frontend /srv/frontend
# The list of files with their fingerprints: the app keeps its files on the phone and asks only for this list at a start
# (frontend/service-worker.js). Exercise videos are not kept.
# version.txt names this version for Settings and tells an open app that there is a newer one (frontend/js/app-version.js).
ARG VERSION="own build"
RUN cd /srv/frontend && rm -f Dockerfile \
  && echo "$VERSION $(find . -type f ! -name files.txt ! -name version.txt -exec sha256sum {} + | sort -k 2 | sha256sum | cut -c 1-12)" > version.txt \
  && find . -type f ! -path './assets/videos/*' ! -name files.txt -exec sha256sum {} + | sort -k 2 > /tmp/files.txt \
  && mv /tmp/files.txt files.txt
