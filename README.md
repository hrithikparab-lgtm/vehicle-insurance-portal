# Motor Insurance Portal — Phase 1 POC

End-to-end vehicle insurance flow: **quote → documents → policy → claim**, with AI
document extraction and damage assessment via AWS Bedrock (Claude vision).

## Architecture

```
┌─────────────────────┐        ┌──────────────────────────┐
│  Frontend (React)   │  HTTPS │   API (Node / Express)    │
│  Render Static Site │ ─────► │   Render Web Service      │
│  Vite build, CDN    │        │   - quote engine          │
└─────────────────────┘        │   - policy PDF (PDFKit)   │
                               │   - claims + Socket.io     │
                               └───────┬─────────┬──────────┘
                                       │         │
                            ┌──────────▼──┐  ┌───▼─────────────┐
                            │ Render       │  │ AWS             │
                            │ Postgres     │  │ S3 (uploads)    │
                            │              │  │ Bedrock (Claude)│
                            └──────────────┘  └─────────────────┘
```

- **Quote engine** (`backend/src/services/quoteEngine.js`) — pure functions, TP slabs +
  OD on IDV, NCB, deductible, add-ons, GST. Rates live in `config/rates.js` (swap with
  the client's real rate card without touching logic).
- **AI** (`bedrockService.js`) — RC, DL, previous policy extraction; inspection & claim
  photo analysis. Wired up; activates the moment AWS env vars are set.
- **Uploads** go straight to S3 (Render disk is ephemeral).

## Backend — local run

```bash
cd backend
cp .env.example .env      # fill DATABASE_URL; AWS vars optional locally
npm install
npm run migrate           # applies schema.sql
npm start                 # http://localhost:4000
```

Without AWS vars set, upload endpoints return a clear 503 ("not configured") and the
rest of the app works normally.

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
| `AWS_REGION` | e.g. `ap-south-1` |
| `AWS_ACCESS_KEY_ID` | your key |
| `AWS_SECRET_ACCESS_KEY` | your secret |
| `S3_BUCKET` | your bucket name |
| `BEDROCK_MODEL_ID` | a Claude vision model id enabled in your account |

**Frontend service**
| Var | Value |
|-----|-------|
| `VITE_API_BASE` | the API service URL |

Then run the migration once against the Render DB (Render Shell or locally with the
external `DATABASE_URL`): `npm run migrate`.

### Notes for the demo
- Put the API on at least a **Starter** instance so the first request doesn't cold-start-timeout.
- The premium rates are **reference placeholders** modelled on the IRDAI TP structure —
  replace `config/rates.js` with the client's real tables when available.
- This is a POC: payment is simulated (no gateway), and policy PDFs are demo documents.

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
```
