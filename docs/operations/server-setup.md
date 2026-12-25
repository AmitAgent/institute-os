# Setting up the server

Decision (2026-12-25): the app and PostgreSQL run on **one Ubuntu server (VPS)**, not on managed Node.js hosting, because
the backups, cron jobs and point-in-time recovery need a full Linux server.

Do the parts in order. S1 to S15 are the lines of `docs/manual-tests/go-live-checklist.md`; tick them there. Use only
made-up students until the go-live gate in `docs/implementation/STATUS.md` is signed. Never paste a password or key into a
chat, an email or Git.

## 1. What to buy and open

| What            | Choose                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| VPS             | **Hostinger KVM 2**: 2 vCPU, 8 GB RAM, 100 GB NVMe, **Ubuntu 24.04 LTS**, India data centre, root access over SSH  |
| Domain          | One for you (the provider). `admin.<domain>` is the super admin site; each institute gets its own host             |
| Files storage   | A private S3-compatible bucket `institute-files` (for example Cloudflare R2)                                       |
| Backup storage  | **Another account**, with its own login: buckets `institute-os-backups`, `institute-os-files`, `institute-os-pitr` |
| Sign-in email   | A free Resend account (ADR-0099): password reset and new-account links                                             |
| Mail for alerts | A mailbox that allows SMTP with an app password. It only sends the server's alerts                                 |

Why KVM 2: 4 GB of memory would do for 1 to 5 institutes (with 100 students the app peaked at about 0.7 GB and PostgreSQL
at 0.3 GB), but Hostinger's 4 GB plan has only 1 vCPU, and a build would slow the website down. Think about the next plan
when `free -h` often shows less than 800 MB available in school hours, swap is used outside a build, or the kernel log
says `Out of memory`.

Keep 24.04: it brings PostgreSQL 16, the version the tests and the backup scripts use. In the backup buckets, turn on a
lock or retention rule for `institute-os-backups` so a stolen server key cannot delete old copies.

**S8:** turn on two-factor login for all of these, and for GitHub and your email. Recovery codes go in the password
manager.

DNS, all pointing at the server's IP address:

- `A` record for `admin.<domain>`.
- An institute on **your** domain: an `A` record for `<name>.<domain>`.
- An institute on **its own** domain: it adds an `A` record `portal` at its own DNS provider. If its domain has a `CAA`
  record, that must allow `letsencrypt.org`.

## 2. On your laptop

**S1**, the backup key. The private key never goes to the server:

```bash
mkdir -p ~/secure && chmod 700 ~/secure
age-keygen -o ~/secure/institute-os-backup.key     # prints the public key: age1...
```

Put the file in the password manager and on paper. Then make these and save each one in the password manager:

```bash
for n in POSTGRES_PASSWORD APP_RW_PASSWORD MIGRATOR_PASSWORD BACKUP_READER_PASSWORD INSTITUTE_DB_PASSWORD_KEY CRON_SECRET; do echo "$n $(openssl rand -hex 32)"; done
for n in AUTH_SECRET INSTITUTE_SECRETS_KEY PITR_PASSPHRASE; do echo "$n $(openssl rand -base64 32)"; done
```

The database passwords are hex on purpose: other characters break a database URL.

## 3. Lock the server

Sign in as root with your SSH key, then make your own user:

```bash
adduser amit && usermod -aG sudo amit
rsync -a --chown=amit:amit ~/.ssh /home/amit
```

**In a second terminal**, check that `ssh amit@<server>` and `sudo -v` work. Only then go on, as that user:

```bash
printf 'PasswordAuthentication no\nPermitRootLogin no\n' | sudo tee /etc/ssh/sshd_config.d/00-institute-os.conf
sudo sshd -t && sudo systemctl reload ssh
sudo ufw default deny incoming
sudo ufw allow OpenSSH
sudo ufw allow 80,443/tcp
sudo ufw enable
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
sudo timedatectl set-timezone Asia/Kolkata         # the cron times are then Indian times
```

Swap, 2 GB. A build needs far more memory than the website (its largest process took 2.2 GB on a Mac), and it runs while
the site is live:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h                                            # Swap: 2.0Gi
```

## 4. Programs

```bash
sudo apt install -y postgresql-16 postgresql-client-16 pgbackrest rclone caddy git curl bsd-mailx msmtp-mta
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
node --version                                     # v22
```

Install `age` 1.3 or newer as in `backup-and-restore.md`, step 1; the one from `apt` is too old.

Two users: `institute` owns the code and runs backups and jobs; `institute-web` runs only the website.

```bash
sudo useradd --system --create-home --shell /bin/bash institute
sudo useradd --system --no-create-home --shell /usr/sbin/nologin --gid institute institute-web
sudo install -d -o institute -g institute -m 750 /opt/institute-os /var/log/institute-os
sudo install -d -o institute -g institute -m 700 /var/backups/institute-os
sudo install -d -o root -g institute -m 750 /etc/institute-os
sudo -iu institute git clone https://github.com/AmitAgent/institute-os.git /opt/institute-os
```

Mail: write `/etc/msmtprc` (`sudoedit`), then `sudo groupadd mailers`, `sudo usermod -aG mailers institute`,
`sudo usermod -aG mailers postgres`, `sudo chown root:mailers /etc/msmtprc` and `sudo chmod 640 /etc/msmtprc`:

```text
defaults
auth on
tls on
account default
host <smtp host>
port 587
from <address>
user <address>
password <app password>
```

Test: `echo test | sudo -iu institute mail -s "Institute OS test" <you>`.

## 5. Settings files

Copy `config/server/app.env.example` to `/etc/institute-os/app.env` and fill it in. **S10** is in it:
`DATABASE_MODE` and `INSTITUTE_DB_PASSWORD_KEY` must be right before the first institute exists.

`/etc/institute-os/ops.env`, for the checks:

```bash
set -a; . /etc/institute-os/app.env; set +a
export BACKUP_LOCAL_DIR="/var/backups/institute-os"
```

`/etc/institute-os/jobs.env`, for migrations and new institutes. It holds the database superuser:

```bash
set -a; . /etc/institute-os/app.env; set +a
export DB_ADMIN_URL="postgresql://postgres:<POSTGRES_PASSWORD>@localhost:5432/institute_os"
export MIGRATION_DATABASE_URL="postgresql://migrator:<MIGRATOR_PASSWORD>@localhost:5432/institute_os"
```

```bash
cd /etc/institute-os
sudo chown root:institute app.env && sudo chmod 640 app.env
sudo chown institute:institute ops.env jobs.env && sudo chmod 600 ops.env jobs.env
sudo -u institute-web cat jobs.env                 # must say: Permission denied
```

## 6. Database (S3, S7)

```bash
sudo -u postgres createdb institute_os
sudo -u postgres psql -c '\password postgres'      # POSTGRES_PASSWORD
sudo -u postgres psql -Atc 'show listen_addresses' # localhost
```

Then as `institute` (`sudo -iu institute`):

```bash
cd /opt/institute-os && npm ci
. /etc/institute-os/jobs.env
read -rs APP_RW_PASSWORD; read -rs MIGRATOR_PASSWORD; read -rs BACKUP_READER_PASSWORD   # paste each, Enter
export APP_RW_PASSWORD MIGRATOR_PASSWORD BACKUP_READER_PASSWORD
npm run db:roles
npm run db:migrate
npm run db:roles                                   # again: only now can it protect the audit log
npm run institute:presets
```

From your laptop, `nc -zv <server> 5432` must fail.

## 7. Website

As `institute`:

```bash
cd /opt/institute-os
NODE_OPTIONS=--max-old-space-size=2048 npm run build && chmod -R g+rwX .next/cache
```

As your own user:

```bash
sudo cp /opt/institute-os/config/server/institute-os.service /etc/systemd/system/
sudo cp /opt/institute-os/config/server/Caddyfile.example /etc/caddy/Caddyfile
sudoedit /etc/caddy/Caddyfile                      # your email and admin host; institutes need no line
sudo systemctl daemon-reload && sudo systemctl enable --now institute-os && sudo systemctl reload caddy
curl https://admin.<domain>/api/health             # {"status":"ok"}
```

Logs: `sudo journalctl -u institute-os -f`.

Now your own account, as in `super-admin.md`: `npm run provider:user` as `institute` with `jobs.env` loaded, then sign in
at `https://admin.<domain>/super` and set up the two-step code at once.

## 8. Two sample institutes

As `institute`, with `jobs.env` loaded, twice with different names (**made-up data only**):

```bash
npm run institute:create -- --slug sample-one --name "Sample One" --preset haryana-board-school \
  --owner-email <email> --owner-name "<name>" --domain <its host>
```

Give one a subdomain of yours and the other a different domain, if you have one. Point the DNS first. Open each host:
Caddy gets the certificate on the first visit, which takes a few seconds. Sign in as the owner.

`--domain` must be exactly the address people will use, without `www.`. Check who may get a certificate, on the server:

```bash
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3000/api/tls/allowed?domain=<its host>'     # 200
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3000/api/tls/allowed?domain=example.com'    # 403
```

### Password reset email

1. At resend.com, add the domain `mail.<domain>` (a subdomain, so its reputation is its own), region **Tokyo**, the
   nearest to India. Leave open and click tracking **off**: it would rewrite the reset link.
2. Add the DNS records exactly as Resend shows them, usually an `MX` and a `TXT` (SPF) on `send.mail` and a `TXT` (DKIM) on
   `resend._domainkey.mail`; newer accounts may be given `CNAME` records. Add a `TXT` on `_dmarc`, if there is none:
   `v=DMARC1; p=none; rua=mailto:<you>`.
3. When it says verified, make an API key with **sending access only**, for this domain only.
4. In `app.env`: `AUTH_EMAIL_DRIVER="resend"`, `AUTH_EMAIL_FROM="no-reply@mail.<domain>"`, `RESEND_API_KEY="re_..."`. Then
   `sudo systemctl restart institute-os`.
5. Use **Forgot password** on both sample institutes. Each email must name that institute and open its own address.
   Nothing arrived: look for `auth_mail_failed` in the log. The free plan stops at 100 emails a day.

## 9. Backups and cron (S2, S4, S5, S11, S12)

Follow `backup-and-restore.md` for `rclone config` (as `institute`), `/etc/institute-os/backup.env` (owner `institute`,
mode 600, every line with `export`) and pgBackRest. Two things to know:

- `backup_reader`'s password goes in `~institute/.pgpass`, mode 600: `localhost:5432:*:backup_reader:<password>`.
- The list of databases, with `jobs.env` loaded. **Do it again after every new institute:**
  `npm run --silent institute:databases -- --backup-urls postgresql://backup_reader@localhost:5432/institute_os`

```bash
. /etc/institute-os/backup.env && /opt/institute-os/scripts/backup-preflight.sh   # every line PASS
/opt/institute-os/scripts/backup-db.sh
/opt/institute-os/scripts/backup-files.sh && FILES_SAMPLE=0 /opt/institute-os/scripts/files-restore-check.sh
```

Then, as your own user, copy the cron file and set the two addresses in it:

```bash
sudo install -o root -g root -m 644 /opt/institute-os/config/server/institute-os.cron /etc/cron.d/institute-os
sudoedit /etc/cron.d/institute-os
```

After 15 minutes, `npm run ops:check` (as `institute`, with `ops.env` loaded) must end with `OK: no alerts`.

## 10. Prove it (S6, S13, S14, S15)

1. **S6:** restore drill on your laptop from the off-site copy (`scripts/restore-drill.sh`).
2. **S13:** restore a copy to a chosen minute with pgBackRest.
3. **S14:** restore sample one with `institute:restore --swap`; sample two must not change.
4. **S15:** make a backup fail on purpose and see the mail arrive at both addresses.
5. Restart the server once: the website, database and cron must come back by themselves.
6. Uptime check on `https://<an institute's host>/api/health` (`monitoring.md`).

## Updating to a new version

As `institute`. Take a backup first; migrations are not undone by going back to older code.

```bash
cd /opt/institute-os && . /etc/institute-os/backup.env && scripts/backup-db.sh
git pull --ff-only && npm ci && \
  NODE_OPTIONS=--max-old-space-size=2048 npm run build && chmod -R g+rwX .next/cache
. /etc/institute-os/jobs.env && npm run db:migrate
```

Then as your own user: `sudo systemctl restart institute-os`, and open the site. Do it when nobody is working: the site
may show errors between the build and the restart.

`NODE_OPTIONS` limits the memory of the build only; the running website does not get it.

## Later improvement

Build in GitHub Actions and copy the finished `.next` output to the server, instead of building there. The server then
needs no spare memory for builds, and the site has no errors while one runs. The build must use the same Node.js version
and the same commit as the code and `node_modules` on the server.
