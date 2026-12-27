# Deployment and maintenance guide

For anyone looking after the live app from the Mac that has the project folder and SSH access. Every step is a command you can copy.

| | |
| --- | --- |
| Live app | https://163-52-42-96.sslip.io |
| Health page | https://163-52-42-96.sslip.io/healthz |
| Server | Ubuntu 24.04, 2 CPUs, 2 GB of memory. Connect with `ssh 163.52.42.96` |
| App folder on the server | `/root/support-agent` |
| Settings and passwords | `/root/support-agent/.env`, only on the server |

**Three rules**

1. **Do not restart `payments` while there are refunds.** The payment mock keeps its records in memory, so a restart loses them.
2. **Never run `docker compose down -v`.** It deletes the database.
3. **Never put `.env`, a password or a key in the repository or in a chat.**

## What is running

| Container | Job | Safe to restart? |
| --- | --- | --- |
| `caddy` | HTTPS. The only one the internet can reach. Renews the certificate by itself | Yes |
| `api` | Webhook, staff pages, health page | Yes |
| `worker` | Sends refunds and recovers unfinished work | Yes |
| `db` | Postgres, with all messages, refunds and logins | Yes, but the app stops for a few seconds |
| `payments` | The client's payment mock | **No**, see rule 1 |
| `local-registry` | Holds the app's images. Reachable only from the server itself | Yes |

## Start a server session

Commands marked **Server** need this first. Run it again each time you connect, and after each deployment.

```sh
ssh 163.52.42.96
```

```sh
cd ~/support-agent
export COMPOSE_FILE=compose.yaml:compose.prod.yaml IMAGE_TAG=$(cat deploy/.current)
```

Type `exit` to leave.

## Check that it is healthy

**Mac:**

```sh
curl https://163-52-42-96.sslip.io/healthz
```

Expect `"ok":true`, the commit that is running, and `openrouter.ai` as the provider. This page does not call the model, so also check for failed model calls.

**Server:**

```sh
docker compose ps
docker compose exec -T db psql -U postgres support_agent -c "select at, model, error from model_calls where not ok order by at desc limit 10"
df -h /
```

Every container should be `Up`, and the disk below 80%.

## Deploy a new version

Merging to `main` does **not** update the server. First, wait until the **Release** run for that commit is green on the repository's [Actions page](https://github.com/dipbd1/ai-customer-support-agent-marko/actions). A red run means a test or safety case failed: do not deploy it.

**Mac**, in the project folder. Run all steps in the same terminal window, and stop if one fails.

1. Choose the version, the newest `main`:

   ```sh
   git fetch origin main
   SHA=$(git rev-parse origin/main)
   echo $SHA
   ```

2. Copy the code to the server:

   ```sh
   ssh 163.52.42.96 'rm -rf support-agent-src && mkdir support-agent-src'
   git archive $SHA | ssh 163.52.42.96 'tar x -C support-agent-src'
   git archive $SHA compose.yaml compose.prod.yaml deploy payments .env.example | ssh 163.52.42.96 'tar x -C support-agent'
   ```

3. Build the image there:

   ```sh
   ssh 163.52.42.96 "cd support-agent-src && docker build --build-arg GIT_SHA=$SHA -t 127.0.0.1:5000/support-agent:$SHA . && docker push 127.0.0.1:5000/support-agent:$SHA"
   ```

4. Start it:

   ```sh
   ssh 163.52.42.96 "cd support-agent && sh deploy/deploy.sh $SHA"
   ```

The last line should be `Running <commit>`. If the new version is not healthy, the script goes back to the previous one and says so. Then check the health page.

If `deploy/Caddyfile` changed, also run `docker compose up -d --force-recreate --no-deps caddy` on the server. The site is away for a few seconds.

## Go back to an earlier version

**Server.** See what was deployed and which images are still there, then start one of them:

```sh
cat deploy/.history
curl -s 127.0.0.1:5000/v2/support-agent/tags/list
sh deploy/deploy.sh PUT_THE_FULL_COMMIT_ID_HERE
```

If the image is not listed, build it with the deployment steps above, using `SHA=<full commit ID>` in step 1. Database changes only add things, so an older version still works with the newer database.

## Change a setting or the model key

**Server:**

```sh
nano .env
```

Change the line, then press Ctrl+O, Enter and Ctrl+X. Apply it by starting the same version again:

```sh
sh deploy/deploy.sh $(cat deploy/.current)
```

- **Model key:** `LLM_API_KEY`. Create keys and set their limits at [OpenRouter](https://openrouter.ai/settings/keys). Send a test message, below, before you disable the old key.
- **Webhook keys:** `WEBHOOK_KEYS`, one per brand, or empty for an open webhook. See [the webhook key](../README.md#the-webhook-key). Whoever sends messages needs the new keys at the same moment.
- **Another model or a backup model:** see "Switch the model" in the [README](../README.md#switch-the-model).
- **Do not change** `POSTGRES_PASSWORD` here. The database keeps its first password, so the app could no longer set itself up.
- **`STAFF_PASSWORD`** needs one more step, below.

## Send a test message

**Mac.** Use a new `event_id` each time, because a repeated one returns the saved reply. This stays in the app's records as a message. If webhook keys are on, put ByteKart's key after `x-webhook-key:`.

```sh
curl https://163-52-42-96.sslip.io/webhook -H 'content-type: application/json' -H 'x-webhook-key: ' -d '{"event_id":"check-'$(date +%s)'","tenant":"bytekart","from":"+88017'$(date +%s | tail -c 9)'","seq":1,"sent_at":"2026-12-27T10:00:00+06:00","text":"Do you give 2 year warranty on the monitor?"}'
```

A working model gives `"status":"done"`. If it says `model_unavailable`, see [Problems](#problems-and-what-to-do).

## Staff logins

The usernames are `nadia` and `rafiq` (all brands) and `aurora-only`. They share one password. To see it, on the **Mac**:

```sh
ssh 163.52.42.96 "grep STAFF_PASSWORD support-agent/.env"
```

To change it, on the **Server**: edit `STAFF_PASSWORD` in `.env` with `nano .env`, using letters and digits only. Then update the logins and sign everyone out:

```sh
docker compose run --rm -T setup node --input-type=module -e '
import pg from "pg";
import { hashPassword } from "/app/src/api/passwords.ts";
const c = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await c.connect();
const r = await c.query("update users set password_hash = $1", [hashPassword(process.env.STAFF_PASSWORD)]);
console.log(r.rowCount + " logins updated");
await c.end();'
docker compose exec -T db psql -U postgres support_agent -c "delete from sessions"
```

## Read the logs

**Server.** Ctrl+C stops following.

```sh
docker compose logs --tail 100 api worker
docker compose logs --tail 50 caddy
docker compose logs -f api worker
```

Refunds by state. `needs_attention` waits for a person on the staff pages:

```sh
docker compose exec -T db psql -U postgres support_agent -c "select state, count(*) from refunds group by state"
```

## Back up and restore

There is no automatic backup. Make one before every deployment. The file holds customer phone numbers, so keep it private.

**Server:**

```sh
mkdir -p ~/backups && chmod 700 ~/backups
docker compose exec -T db pg_dump -U postgres -Fc support_agent > ~/backups/$(date +%F-%H%M).dump
ls -lh ~/backups
```

**Restore.** This replaces everything in the database with the backup. Put the real file name in the first line:

```sh
F=~/backups/PUT_THE_FILE_NAME_HERE.dump
ls -l $F && docker compose stop api worker
docker compose exec -T db dropdb -U postgres --force support_agent
docker compose exec -T db createdb -U postgres support_agent
docker compose exec -T db pg_restore -U postgres -d support_agent --exit-on-error < $F
sh deploy/deploy.sh $(cat deploy/.current)
```

Stop if the first `ls` does not show the file.

## Put the demo data back

This **deletes every message, refund and audit record** and loads the original orders and policies. Logins stay. With no refunds left, this is the one time to restart `payments`, so that both start empty.

**Server:**

```sh
docker compose run --rm -T setup node src/db/reset.ts --yes
docker compose restart payments
```

## Regular care

| When | What |
| --- | --- |
| Every day while it is live | Open the health page, and check failed model calls and refunds that need attention |
| Every week | Check the OpenRouter credit and the key's limit and expiry date, check the disk, make a backup |
| When the disk is above 80% | `docker builder prune -f`, which removes only build leftovers |
| When Ubuntu asks for a restart | Security updates install by themselves, but some need a restart. See below |

**Restart the server.** All containers start again by themselves, but the payment mock forgets its refunds. Do it when no refund is in progress, or put the demo data back afterwards. To see if a restart is needed, on the **Server**:

```sh
ls /var/run/reboot-required
```

"No such file" means no. Otherwise make a backup, run `reboot`, wait two minutes and open the health page.

## Problems and what to do

| What you see | Likely cause | What to do |
| --- | --- | --- |
| Every message is handed to a person with `model_unavailable` | The model refuses or cannot be reached | Look at the failed model calls. `HTTP 402`: add OpenRouter credit or raise the key's limit. `HTTP 401`: the key is wrong or disabled. `HTTP 429`: too many requests, wait |
| The site does not open at all | Server or `caddy` is down | `ssh` in and run `docker compose ps`. If you cannot connect, restart the server from the VPS provider's control panel |
| The site shows a 502 error | `api` is down | Read its logs, then `sh deploy/deploy.sh $(cat deploy/.current)` |
| Certificate warning | `caddy` could not renew | Read the `caddy` logs. Ports 80 and 443 must be open |
| Approved refunds do not move | `worker` is down, or the mock is failing, which it does on purpose | Wait two minutes, then read the `worker` logs and run `docker compose restart worker` |
| Refunds in `needs_attention` | The app will not guess about money | Open the refund on the staff pages. Compare it with the provider's list, below, before you retry it or mark it as paid |
| `deploy.sh` says "not healthy" | The new version does not start | The previous version is back. Read the `api` and `setup` logs |
| "no space left on device" | Disk full | `docker builder prune -f` |

The payment provider's own list of refunds, on the **Server**:

```sh
docker compose exec -T payments python3 -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:9000/refunds').read().decode())"
```

## Set up a new server

1. Get an Ubuntu 24.04 server with ports 22, 80 and 443 open, and add your public SSH key to it. Use its address in place of `163.52.42.96` everywhere.
2. **Server.** Install Docker, start the image store, and create the folder:

   ```sh
   apt-get update && apt-get install -y docker.io docker-compose-v2 docker-buildx
   docker run -d --name local-registry --restart unless-stopped -p 127.0.0.1:5000:5000 -v local-registry:/var/lib/registry registry:2
   mkdir -p ~/support-agent
   ```

3. **Mac.** Do steps 1 to 3 of [Deploy a new version](#deploy-a-new-version).
4. **Server.** Create the settings with `cd ~/support-agent && cp .env.example .env && chmod 600 .env && nano .env`. Fill in the three passwords (make each with `openssl rand -hex 16`), the model lines, and these two:

   ```sh
   SITE_ADDRESS=163-52-42-96.sslip.io
   IMAGE=127.0.0.1:5000/support-agent
   ```

   `sslip.io` is a free service that turns an address in a name into that address, so no domain is needed. With your own domain, point it to the server and write it here instead. `IMAGE` is a new line.

5. **Mac.** Do step 4 of the deployment, then check the health page.

GitHub can also deploy by itself after each merge. That is not set up; the [README](../README.md#release-and-roll-back) says what it needs.
