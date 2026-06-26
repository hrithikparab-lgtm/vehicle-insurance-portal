# Motor Insurance Portal — Phase 1 POC

End-to-end vehicle insurance flow: **quote → documents → policy → claim**, with AI
document extraction and damage assessment via the **Anthropic Claude API** (Claude vision).

## Architecture

```
┌─────────────────────┐        ┌──────────────────────────┐
│  Frontend (React)   │  HTTPS │   API (Node / Express)    │
│  Render Static Site │ ─────► │   Render Web Service      │
│  Vite build, CDN    │        │   - quote engine          │
└─────────────────────┘        │   - policy PDF (PDFKit)   │
                               │   - claims + Socket.io    │
                               │   - file storage          │
                               └───────┬──────────┬─────────┘
                                       │          │
                            ┌──────────▼───┐  ┌───▼──────────────────┐
                            │ Render        │  │ Anthropic Claude API │
                            │ Postgres      │  │ api.anthropic.com    │
                            │ - app data    │  │ Claude vision:       │
                            │ - file blobs  │  │ doc extract + damage │
                            └───────────────┘  └──────────────────────┘
```

- **Quote engine** (`backend/src/services/quoteEngine.js`) — pure functions, TP slabs +
  OD on IDV, NCB, deductible, add-ons, GST. Rates live in `config/rates.js` (swap with
  the client's real rate card without touching logic).
- **AI** (`backend/src/services/claudeService.js`) — RC, DL, previous-policy extraction;
  inspection & claim photo analysis. Calls `api.anthropic.com` directly via `fetch`
  (model `claude-sonnet-4-6`), no SDK. Activates the moment `ANTHROPIC_API_KEY` is set.
- **Uploads** are stored as binary blobs in Postgres (`file_storage` table) and served
  via `/api/files/:id`. Render's disk is ephemeral, so storing in Postgres keeps the POC
  self-contained — no AWS needed.

## Backend — local run

```bash
cd backend
cp .env.example .env      # fill DATABASE_URL; ANTHROPIC_API_KEY optional locally
npm install
npm run migrate           # applies schema.sql
npm start                 # http://localhost:4000
```

Without `ANTHROPIC_API_KEY` set, uploads still succeed — the file is stored in Postgres
and AI extraction is simply marked `pending` instead of running. The rest of the app
works normally.

## Frontend — local run

```bash
cd frontend
cp .env.example .env      # VITE_API_BASE=http://localhost:4000
npm install
npm run dev               # http://localhost:5173
```

## Deploy to Render

The repo includes `render.yaml` (Blueprint). In Render: **New → Blueprint**, point at the
repo, and it provisions the Postgres DB, the API web service, and the static frontend.

After the first deploy, set these in the Render dashboard:

**API service**
| Var | Value |
|-----|-------|
| `DATABASE_URL` | auto-wired from the Render database |
| `FRONTEND_ORIGIN` | the static site URL (e.g. `https://vehicle-insurance-web.onrender.com`) |
| `ANTHROPIC_API_KEY` | your key from `console.anthropic.com` |

**Frontend service**
| Var | Value |
|-----|-------|
| `VITE_API_BASE` | the API service URL |

Then run the migration once against the Render DB (Render Shell or locally with the
external `DATABASE_URL`): `npm run migrate`.

### Notes for the demo
- The blueprint runs the API on Render's **Free** instance ($0/mo). It spins down after
  ~15 min of inactivity and takes ~30-60s to cold-start on the next request — fine for a
  demo, but bump `plan: free` to `plan: starter` in `render.yaml` (~$7/mo) if you need it
  always-on. **Heads up:** Render's free Postgres expires 30 days after creation (then a
  14-day grace period before the data is deleted), so export anything you want to keep, or
  upgrade the DB before then.
- The premium rates are **reference placeholders** modelled on the IRDAI TP structure —
  replace `config/rates.js` with the client's real tables when available.
- This is a POC: payment is simulated (no gateway), and policy PDFs are demo documents.

### Production hand-off (planned targets)
The POC deliberately keeps everything inside Render + the Claude API. Before a production
hand-off you'd typically swap two pieces — the interfaces are already isolated so the
routes don't change:
- **File storage**: replace `storageService.js` (Postgres blobs) with **AWS S3** or a
  Render Disk. The `uploadBuffer` / `getFile` interface stays the same.
- **AI transport**: the Claude calls in `claudeService.js` can be pointed at **AWS Bedrock**
  instead of `api.anthropic.com` if the client standardises on AWS — same prompts, same
  JSON output, only the transport changes.

## API reference (brief)

| Method | Path | Purpose |
|--------|------|---------|
| POST | `/api/quotes/calculate` | Live premium, no persistence |
| POST | `/api/quotes` | Save quote + vehicle |
| POST | `/api/documents/:type` | Upload + AI extract (rc, dl, prev_policy, inspection, claim) |
| POST | `/api/policies/issue` | Issue policy from quote, generate PDF |
| GET  | `/api/policies/:id/pdf` | Download policy PDF |
| POST | `/api/claims` | Raise a claim |
| POST | `/api/claims/:id/photo` | Upload accident photo + AI assessment |
| PATCH| `/api/claims/:id/status` | Update claim status (emits Socket.io) |
