# Web server image: Caddy with the Caddyfile and the frontend baked in.
# Build context: the repository root (docker-compose.yml and the GitHub compose file set it).
FROM caddy:2
COPY Caddyfile /etc/caddy/Caddyfile
COPY frontend /srv/frontend
