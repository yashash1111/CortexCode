# Self-Hosted Judge0 CE Deployment for CortexCode

Free, open-source **Judge0 Community Edition (`v1.13.1`)** isolated execution stack with PostgreSQL, Redis, `isolate` workers, and automatic HTTPS via Caddy.

> **Important:** Standard Render Web Services run unprivileged containers without Linux cgroup nesting and **cannot** run Judge0's `isolate` sandbox. Deploy this stack on a dedicated Linux host/VPS separate from the CortexCode API and Neon database.

## Minimum Host Requirements
- **OS:** Ubuntu 22.04 / 24.04 LTS or Debian 12 (x86_64 recommended for full multi-language compiler images)
- **Resources:** 2 vCPU, 2 GB+ RAM (4 GB recommended for Java/C++ compilation), 20 GB+ disk
- **Free-Tier Hosting Options:** Oracle Cloud Always Free VM, AWS/GCP Free Tier VM, or a dedicated self-hosted Linux node
- **Kernel / cgroup check:** Ensure cgroups are mounted (`/sys/fs/cgroup`). On Ubuntu 22.04+ with cgroup v2, if `isolate` reports a cgroup error, add `systemd.unified_cgroup_hierarchy=0` to `GRUB_CMDLINE_LINUX` in `/etc/default/grub`, run `sudo update-grub`, and reboot.

## Setup Steps

1. **Firewall (isolate workers, Redis, and Postgres from the internet):**
   ```bash
   sudo ufw default deny incoming
   sudo ufw allow 22/tcp
   sudo ufw allow 80/tcp
   sudo ufw allow 443/tcp
   sudo ufw enable
   ```

2. **Configure secrets (never commit `judge0.conf` or `.env`):**
   ```bash
   cd infrastructure/judge0
   cp .env.example .env
   cp judge0.conf.example judge0.conf
   # Generate strong secrets:
   openssl rand -hex 32
   ```
   Edit `.env` (`JUDGE0_DOMAIN`) and `judge0.conf` (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `AUTHN_TOKEN`).

3. **Start the stack:**
   ```bash
   docker compose up -d db redis
   sleep 10
   docker compose up -d server workers caddy
   ```

4. **Verify Judge0 health & authentication:**
   ```bash
   curl -H "X-Auth-Token: YOUR_AUTHN_TOKEN" https://judge0.yourdomain.com/about
   ```

5. **Connect CortexCode Express API (Render Environment):**
   Set these environment variables in Render (`cortexcode-api`):
   - `JUDGE0_API_URL=https://judge0.yourdomain.com`
   - `JUDGE0_API_KEY=<same value as AUTHN_TOKEN in judge0.conf>`
