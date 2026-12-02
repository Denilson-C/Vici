# Vici Sync Server (NAS)

Lightweight zero-dependency Node.js sync server to synchronize your Vici account, connected devices (PC, phone, tablet), listening history, and active playback across devices.

## Quick start on your NAS (Docker Compose)

```bash
cd sync-server
docker compose up -d --build
```

Then in Vici (PC, phone, and tablet):
1. Open **Settings → Account & Sync**
2. Select/name the current device (`PC`, `Celular`, `Tablet`)
3. Enter `http://<NAS-IP>:8787`, create your account on the first device, and sign in with the same account on the other devices.
