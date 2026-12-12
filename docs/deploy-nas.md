# Run Sport App on the NAS

A step-by-step guide for an OpenMediaVault NAS with Docker and Tailscale. At the end the app runs in Docker on the NAS and opens on your phone and PC at a private `https://<nas>.<tailnet>.ts.net` address with a valid certificate, so it can also be installed as an app (PWA).

How it fits together:

```
phone / PC (Tailscale on)
        |  https://nas.your-tailnet.ts.net   (valid certificate from Tailscale)
        v
tailscale serve on the NAS  --->  127.0.0.1:<HTTP_PORT>  (Caddy container)
                                          |-- frontend files
                                          '-- /api --> api container --> db container (PostgreSQL)
                                                       worker container (Garmin import, once it is merged)
```

Only Tailscale is reachable from outside the NAS. The app's own port listens on `127.0.0.1` (the NAS itself), so nothing new is opened on your home network.

The folder used below is the one you created:

```
/srv/dev-disk-by-uuid-e108c2e5-68de-40b6-8f65-71fbb99cdfe4/Sport App
```

The name has a space in it, so always put the path in quotes in commands.

## What you need

- The **omv-extras compose plugin** (Services > Compose), with its **Compose Files** shared folder set in Services > Compose > Settings.
- SSH access to the NAS for a few commands (OMV: **Services > SSH** enabled; log in as `root` or a user in the `_ssh` group). On Windows open PowerShell and run `ssh root@<nas-name-or-ip>`.
- Tailscale on the NAS and on your phone and PC, all in the same tailnet.
- Optional: an Anthropic API key for the coach. Without one the app works, the coach features just stay off.

## 1. Copy the files to the NAS

1. On your PC, open https://github.com/fabricefrei/sport-app (signed in), click **Code > Download ZIP**.
2. Unzip it. You get a folder `sport-app-main`.
3. Open the SMB share and the `Sport App` folder. Copy **the contents** of `sport-app-main` into it (not the folder itself). Afterwards `Sport App` should directly contain `docker-compose.yml`, `Caddyfile`, `.env.example`, `backend`, `frontend`, `data`, `deploy`, `docs`.

   `.env.example` starts with a dot; if you do not see it, turn on **View > Show > Hidden items** in Explorer.

## 2. Find a free port

The app needs one port on the NAS. The default is `8080`, which is often taken. Over SSH:

```bash
sudo ss -tlnp                                        # every port something listens on
docker ps --format 'table {{.Names}}\t{{.Ports}}'    # ports your containers use
tailscale serve status                               # what Tailscale already serves
```

Pick a number that appears in none of them, for example `8091`. Check one number directly with `sudo ss -tlnp | grep ':8091 '`; no output means it is free.

Also note whether `tailscale serve status` already shows something on **443**. If yes, the app gets HTTPS port **8443** in step 5 instead.

## 3. Create the settings file (.env)

Do this over SSH, so the file gets Linux line endings:

```bash
cd "/srv/dev-disk-by-uuid-e108c2e5-68de-40b6-8f65-71fbb99cdfe4/Sport App"
cp .env.example .env
openssl rand -hex 24      # run twice: one password for the database, one for your login
nano .env
```

Change these lines (in nano: arrow keys to move, Ctrl+O then Enter to save, Ctrl+X to quit):

| Setting | Set it to |
| --- | --- |
| `POSTGRES_PASSWORD` | the first random password. Letters and digits only (`openssl rand -hex` gives exactly that); characters like `/` or `@` would break the database address. |
| `DATABASE_URL` | `postgresql+psycopg://sport:<the same database password>@db:5432/sport`. Note `@db`, not `@localhost`: `db` is the database container. |
| `APP_USER`, `APP_DISPLAY_NAME` | your login name and the name the app shows |
| `APP_PASSWORD` | your login password (the second random one, or one you choose) |
| `SEED_SAMPLE_DATA` | `true` fills your account with a demo week so every screen has something to show; `false` starts empty. Weekly planning by the coach is not built yet, so `true` is the more useful choice for now. |
| `COOKIE_SECURE` | leave `true` (the app is served over HTTPS) |
| `ANTHROPIC_API_KEY` | your key from console.anthropic.com, or leave it as is to run without the coach |

`HTTP_PORT` and `HTTP_BIND` are only used by the command-line setup at the end of this guide; with the plugin the port goes into the compose file in step 4.

`.env` holds your passwords. It stays on the NAS; never upload it anywhere. Anyone who can open the SMB share can read it, so keep that share private.

## 4. Start the app with the compose plugin

The plugin keeps every compose file in its own folder, so the repo's `docker-compose.yml` (which uses paths like `./backend`) does not work there as is. `deploy/omv-compose.yml` is the same setup with full paths to your `Sport App` folder.

1. Open `deploy/omv-compose.yml` from the SMB share in a text editor and copy everything.
2. In OMV go to **Services > Compose > Files**, click **+ (Add)**.
3. **Name:** `sport-app`. **File:** paste the text.
4. In the paste, find the caddy line `- "127.0.0.1:8080:8080"` and change the **first** `8080` to your free port from step 2, for example `- "127.0.0.1:8091:8080"`.
5. Leave the **Environment** box empty (the settings come from `Sport App/.env`). Save.
6. Select the new `sport-app` row and click **Up**.

The first start takes a few minutes: it downloads PostgreSQL and Caddy and builds the app image. On its first start the api creates the database tables and your user; later starts leave your data alone.

Check it worked: **Services > Compose > Containers** should show `sport-app-db-1`, `sport-app-api-1` and `sport-app-caddy-1` as running (the plugin's logs button shows each container's output; the api's should end with `Application startup complete`). Over SSH, `curl -I http://127.0.0.1:8091` (your port) should answer `HTTP/1.1 200 OK`.

## 5. Add HTTPS with Tailscale

### 5a. Turn on HTTPS certificates (once per tailnet)

1. Open the Tailscale admin console: https://login.tailscale.com/admin/dns
2. Make sure **MagicDNS** is enabled.
3. Under **HTTPS Certificates**, click **Enable HTTPS**.

This gives each device a name like `nas.tail1234.ts.net` with a real certificate. Note: the device and tailnet names are published in the public certificate logs. If that bothers you, rename the device in the admin console first.

### 5b. Point Tailscale at the app

If Tailscale is installed directly on the NAS (the usual OMV setup; `tailscale status` works in the SSH shell):

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:8091
```

Use your own port instead of `8091`. If 443 is already used by another service (step 2), use `--https=8443` instead.

`--bg` keeps it running after reboots. Check with `tailscale serve status`; it prints the address, for example `https://nas.tail1234.ts.net` (or `https://nas.tail1234.ts.net:8443`). The first request can take a few seconds while the certificate is fetched.

If Tailscale runs in a Docker container instead:

- With `network_mode: host`: run the same command inside it, `docker exec <tailscale-container> tailscale serve --bg --https=443 http://127.0.0.1:8091`.
- Without host networking the container cannot reach `127.0.0.1` of the NAS. In the plugin's `sport-app` file change the caddy port line to `- "8091:8080"` (without `127.0.0.1:`), click Up, and serve `http://<NAS LAN IP>:8091` instead. The port is then also reachable from your home network over plain HTTP, but sign-in only works over HTTPS.

To remove it later: `sudo tailscale serve --https=443 off`.

## 6. Open it on your phone

1. Tailscale on the phone: connected.
2. Open the address from step 5b in the browser and sign in with `APP_USER` / `APP_PASSWORD`.
3. Install as an app: iPhone Safari **Share > Add to Home Screen**; Android Chrome **menu > Add to Home screen / Install app**.

## Updating to a new version

1. Download the new ZIP and copy its contents over the old files in `Sport App` (replace when Windows asks). Your `.env` is not in the ZIP, so it stays as it is.
2. If `deploy/omv-compose.yml` changed, paste it into the plugin's `sport-app` file again (and set your port again).
3. In the plugin, select `sport-app` and click **Up**. The compose file says `pull_policy: build`, so Up rebuilds the app from the new files.

Database changes are applied automatically on start. Your data lives in Docker volumes, not in the folder, so replacing the files never touches it. Compare your `.env` with the new `.env.example` once in a while; new settings show up there.

## Backups

The data is in the Docker volume `sport-app_db-data` (and `sport-app_garmin-data` once the Garmin import is merged). Make a database dump into the `Sport App` folder, where your normal NAS backup picks it up:

```bash
cd "/srv/dev-disk-by-uuid-e108c2e5-68de-40b6-8f65-71fbb99cdfe4/Sport App"
mkdir -p backups
docker exec sport-app-db-1 pg_dump -U sport sport > "backups/sport-$(date +%F).sql"
```

Restore into an empty database: `docker exec -i sport-app-db-1 psql -U sport sport < backups/sport-YYYY-MM-DD.sql`. To make it automatic, add the dump command as a daily job in OMV under **System > Scheduled Tasks**.

## Everyday commands

Most things are buttons in **Services > Compose**: Up, Down (keeps the data), Restart, and logs per container. A few need SSH:

| What | Command |
| --- | --- |
| Add a user (partner) | `docker exec -it sport-app-api-1 python -m app.cli create-user <name> --name "<Name>"` |
| Reset the demo week | `docker exec sport-app-api-1 python -m app.cli seed-sample <name>` |
| Status of all containers | `docker ps --filter name=sport-app` |

Never delete the volumes `sport-app_db-data` or `sport-app_caddy-data` (for example with `docker compose down -v` or a volume prune): they hold all data.

## Without the plugin: plain docker compose over SSH

If you ever stop using the plugin, the repo's own `docker-compose.yml` works from the folder itself. Set `HTTP_PORT` in `.env` to your free port (leave `HTTP_BIND=127.0.0.1`), then:

```bash
cd "/srv/dev-disk-by-uuid-e108c2e5-68de-40b6-8f65-71fbb99cdfe4/Sport App"
docker compose up -d --build
```

Both ways use the same project name (`sport-app`) and the same volumes, so your data carries over. Run only one of them at a time.

## When something does not work

| Symptom | Likely cause and fix |
| --- | --- |
| `port is already allocated` on Up | The port is taken. Pick another free port (step 2), change it in the plugin's `sport-app` file, click Up again, and update the `tailscale serve` target. |
| Sign-in does nothing or you are signed out at once | You opened the app over plain `http://` with `COOKIE_SECURE=true`. Use the `https://…ts.net` address. |
| `tailscale serve` asks you to open a link | HTTPS certificates are not enabled yet; open the link or do step 5a. |
| The ts.net address does not load on the phone | Tailscale on the phone is off, or MagicDNS is off in the admin console. |
| api keeps restarting, log says `password authentication failed` | The password in `DATABASE_URL` differs from `POSTGRES_PASSWORD`, or `POSTGRES_PASSWORD` was changed after the first start (the database keeps the first one). Make both match the first password. |
| api log says `connection refused` to `localhost` | `DATABASE_URL` still says `@localhost`; it must say `@db`. |
| api log shows `Permission denied` on `/srv/data` | The files copied over SMB are not readable for others. Run `chmod -R o+rX "/srv/dev-disk-by-uuid-e108c2e5-68de-40b6-8f65-71fbb99cdfe4/Sport App"`. |
| Coach says the AI is not set up | `ANTHROPIC_API_KEY` is missing or wrong in `.env`. After changing it click Down, then Up in the plugin (a restart alone does not reread `.env`). |
