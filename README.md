# เด็กแว้นปะทะหมาปากซอย (Dek Van vs Thai Soi Dog)

A real-time, voice-controlled multiplayer chase game built with Express, Socket.IO, HTML5 Canvas 2D, and Web Audio API.

- **เด็กแว้น (Dek Van)**: Sustain a continuous loud *"แง๊นนนน"* rev sound into your microphone to accelerate your loud-pipe motorbike toward the finish line (`1000m`), managing breath pauses smoothly.
- **หมาปากซอย (Thai Soi Dog)**: Bark *"โฮ่ง!"* in a steady rhythm (`250ms–670ms`) to build combo speed bursts while conserving stamina and avoiding exhaustion.

## Project Structure

```text
├── package.json
├── README.md
├── shared/
│   ├── constants.js        # Shared physics, timing, and audio filter config
│   └── gameEngine.js       # Deterministic GameEngine + BotController AI
├── server/
│   └── index.js            # Express + Socket.IO authoritative 30Hz game server
├── public/
│   ├── index.html          # Main game lobby, canvas race UI, calibration modal
│   ├── lab.html            # Phase 1 standalone microphone & DSP test lab
│   ├── css/style.css       # Desktop & mobile-portrait responsive layout
│   └── js/
│       ├── app.js          # Game flow, modes (Quick Match, Room, VS Bot, Local)
│       ├── netClient.js    # Socket.IO wrapper + 60fps snapshot interpolation
│       ├── renderer.js     # Thai soi parallax Canvas 2D renderer
│       ├── lab.js          # Phase 1 audio lab controller
│       └── audio/
│           ├── micEngine.js     # 200Hz-3kHz bandpass DSP + sustain/onset detector
│           ├── calibration.js   # 3-step mic calibration + localStorage profile
│           └── sfxEngine.js     # Procedural Web Audio SFX (headphone/speaker modes)
└── tests/
    └── gameEngine.test.js  # Unit & Socket.IO server integration tests
```

## Prerequisites

- **Node.js 18+** (ESM + `node --test`)
- A modern browser with microphone access (or use the built-in **"โหมดจำลองเสียง"** simulated voice controls if no mic is connected).

## Setup & Local Run

```bash
npm install
npm test
npm start
```

Open in your browser:
- Main Game: `http://localhost:3000/`
- Phase 1 Mic Test Lab: `http://localhost:3000/lab.html`
- Health Check: `http://localhost:3000/health`

> **Note on Microphone Permissions:** Browsers require `https://` or `http://localhost` (`127.0.0.1`) to grant `navigator.mediaDevices.getUserMedia`. When testing on a phone over LAN, deploy with HTTPS (see below) or use a tunnel such as Cloudflare Tunnel / ngrok.

## HTTPS Deployment

### Render
1. Push this repository to GitHub.
2. Create a new **Web Service** on Render.
3. Configure:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
4. Render automatically provisions HTTPS and WebSocket (`wss://`) support.

### Railway
1. Connect your GitHub repository in a new Railway project.
2. Railway detects `package.json` and runs `npm install` + `npm start` automatically.
3. Expose the service domain under **Settings → Networking** (HTTPS + WebSockets enabled by default).
4. Set healthcheck path to `/health`.

### Fly.io
1. Install `flyctl` and run `fly launch` in the project root.
2. Ensure `internal_port = 3000` (or match `PORT`) and `force_https = true` in `fly.toml`:
   ```toml
   [http_service]
     internal_port = 3000
     force_https = true
     auto_stop_machines = "stop"
     auto_start_machines = true
     min_machines_running = 0
   ```
3. Deploy with `fly deploy`.
