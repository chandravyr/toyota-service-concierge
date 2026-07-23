# Toyota AI Service Concierge — Live Demo

**A working conversational AI concept for Toyota UAE service booking on WhatsApp.**
Built by Chandraveer "Johnny" Singh Rathore for Al-Futtaim Automotive's Conversational AI Product role (Req. 179327).

*Not affiliated with or endorsed by Al-Futtaim Automotive or Toyota.*

---

## What it does

A WhatsApp-style AI concierge with three live tools:
- `check_availability` — queries open service slots
- `book_appointment` — confirms a booking and sends a reference
- `escalate_to_human` — routes to the right department (Service Advisor, Complaints, Warranty Desk) with the full conversation attached

An **Agent Trace** panel renders every tool call in real time — so the architecture is visible alongside the conversation, not just the output.

## Try it

> [Live demo](https://your-vercel-url.vercel.app) — open it, pick a suggestion chip, watch the model reason and call tools in real time.

---

## Run locally

```bash
npm install
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
npm run dev
```

Then open `http://localhost:5173`.

## Deploy to Vercel (one-time setup)

1. Push this repo to GitHub
2. [vercel.com/new](https://vercel.com/new) → import the repo
3. Settings → Environment Variables → add `ANTHROPIC_API_KEY` = your key from [console.anthropic.com](https://console.anthropic.com)
4. Deploy — Vercel auto-builds on every push from here on

---

## Architecture

```
Browser (React)
    │
    ├── /api/claude  ← Vercel serverless function (holds API key server-side)
    │       │
    │       └── Anthropic Messages API (claude-sonnet-4-6, live tool-calling)
    │
    └── Mock backends (check_availability, book_appointment, escalate_to_human)
         Would connect to DMS / service-calendar / department queues in production
```

---

## Built by

**Chandraveer "Johnny" Singh Rathore** — 10+ years PM, conversational AI since 2021 (Sprinklr Modern Care: voice/text bot routing, 40s AHT reduction globally, Genesis and Honda deployments).

[linkedin.com/in/chandravyr](https://linkedin.com/in/chandravyr) · contact.chandraveer@gmail.com
