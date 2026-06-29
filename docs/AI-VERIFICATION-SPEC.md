# AI Verification Engine — Design Spec

**Status:** Draft for build · **Context:** Independent platform (not a licensed insurer or
intermediary as of this writing) · **Scope:** Motor insurance application verification.

> **Legal note (read first).** This document is an engineering spec, not legal advice. In
> India, issuing, binding, soliciting, or selling insurance is regulated by IRDAI and
> requires an insurer/intermediary registration (or operating under one). This spec is
> deliberately designed so the platform builds and runs the **verification decision engine**
> only — the legal, valuable core for an independent tech platform — while policy issuance and
> premium collection sit behind a clearly-marked integration boundary handled by a licensed
> partner or by us later (post-registration or via the IRDAI Regulatory Sandbox 2025).
> **Confirm the regulatory specifics with an insurance-compliance professional before
> enabling any auto-issue path.**

---

## 1. What we are building

A verification engine that takes an applicant's documents, typed details, and a guided
inspection video, and produces a single, explainable output:

> **a verification verdict (`approve` / `reject` / `review`) + a confidence score + a risk
> dossier of every signal and its evidence.**

That output is the product. For an independent platform it is consumed in one of three ways:

1. **B2B / partner model (recommended start):** the dossier + verdict is handed to a licensed
   insurer or intermediary, who performs the actual issuance and payment. We are the tech
   layer; we never bind cover.
2. **SaaS model:** insurers/brokers integrate our engine into their own onboarding.
3. **Direct model (future):** only after we hold an IRDAI registration or operate inside the
   Regulatory Sandbox. Until then, the issuance/payment modules in this spec stay disabled.

What stays the same across all three: the AI pipeline, the decision engine, the review queue,
and the audit trail. What changes is only who is on the other side of the issuance boundary.

---

## 2. The user journey (and what the user needs)

**Prerequisites the user must have**

- A smartphone with a working camera and a stable connection.
- The **physical vehicle present**, in daylight, reasonably clean (live walk-around, not old footage).
- Documents: RC, Driving Licence, previous insurance policy (for NCB) — as clear photos, or
  ideally fetched digitally from DigiLocker.
- A few minutes of uninterrupted time for the guided capture.

**Stages**

1. **Sign-up & consent.** Phone/email verification + explicit, logged consent to process
   documents and video (required under the DPDP Act — see §8).
2. **Enter details.** Owner + vehicle info. This is the *claimed* data everything is checked against.
3. **Upload documents.** RC, DL, previous policy — or DigiLocker fetch. A quality gate accepts
   or rejects each upload instantly ("too blurry, retake").
4. **Guided inspection video.** The app coaches in real time ("show the front… now the plate…
   now the odometer… now the left side"). Guidance is what makes the video trustworthy.
5. **Processing.** Progress screen while the pipeline runs (target: under a few minutes).
6. **Verdict.** One of:
   - **Approved** → dossier marked clean; handed to the issuance partner for quote/payment/policy.
   - **Needs review** → "quick check, you'll hear back within X hours"; enters the reviewer queue.
   - **Rejected** → with a clear, specific reason and a fix path where possible.

**Worked example.** Rajesh insures his Maruti Swift (MH04 AB 1234). Extraction reads the RC as
`MH04AB1234`, owner `RAJESH K SHARMA`, `MARUTI SUZUKI SWIFT VXI`. Normalization strips the
hyphens from his typed `MH-04-AB-1234` (exact match); fuzzy name matching accepts "Rajesh Kumar
Sharma" vs "RAJESH K SHARMA"; semantic match accepts "Maruti Swift" vs "MARUTI SUZUKI SWIFT VXI".
The video's ANPR reads the plate as `MH04AB1234` (matches RC); damage analysis across frames finds
a minor rear-bumper scratch, logged as pre-existing. No tampering, no duplicates, NCB 20%
consistent with the prior policy → **auto-approve**, dossier to partner. If instead the video plate
read `MH04AB1284`, the engine can't tell "wrong car" from "dirty plate misread," so it routes to
**review** with exactly that note rather than auto-rejecting.

---

## 3. The verification pipeline

Seven stages. Each emits **signals** (see §4) that flow into the decision engine. The governing
principle: **use the right tool per signal.** Claude is the extraction/classification/reasoning
and synthesis engine; it is *not* relied on for pixel-forensics or exact-duplicate detection —
those use dedicated algorithms.

| # | Stage | Purpose | Primary tooling |
|---|-------|---------|-----------------|
| 1 | Intake & quality gate | Reject illegible/incomplete uploads before spending on analysis | Heuristics (blur, resolution, file type), liveness/continuity checks on video |
| 2 | Extraction | Pull structured fields from docs + video keyframes | Claude vision (existing functions) + ANPR model + DigiLocker |
| 3 | Normalization | Canonicalize before comparing (uppercase, strip separators, standardize dates/names) | Deterministic code |
| 4 | Matching | Compare claimed vs extracted vs external; per-field match scores | Fuzzy (names) + semantic (make/model, via Claude) + exact (IDs) |
| 5 | Fraud & tampering | Forgery, duplicates, cross-application rings, external DB mismatch | Image forensics (ELA/metadata) + pHash/embeddings + VAHAN/Sarathi + Claude for obvious edits |
| 6 | Decision engine | Aggregate signals + confidence → verdict | Deterministic threshold logic over the signal set |
| 7 | Human-in-the-loop | Reviewer queue for flagged cases, AI findings pre-summarized | Reviewer dashboard + copilot |

### Stage notes

- **Video (stage 1–2).** A video is frames over time. Sample keyframes (scene-change or ~1–2 fps),
  discard blurry/dark ones, run vision on the good frames, then **aggregate** (a dent seen across
  5 frames > a dent in 1). For production-grade damage localization, a purpose-trained car-damage
  CV model beats a general vision LLM — hybrid is the strong play (specialized model detects,
  Claude writes the assessment). Plate reading uses a dedicated **ANPR** model, then cross-checks
  against the RC. **Anti-spoofing** is the under-rated part: confirm it's a genuine, continuous
  walk-around of *this* car — guarded by guided capture, continuity checks, plate-in-video↔RC
  match, and screen-recording/replay detection.
- **Extraction (stage 2).** Where the user has them, pull RC/DL straight from **DigiLocker** —
  issuer-verified data sidesteps both OCR error and tampering. Every extracted field carries a
  per-field confidence; low-confidence fields auto-route to review.
- **Matching (stage 4).** Never use literal string equality — it rejects legitimate applicants.
  Names: fuzzy (Jaro-Winkler/Levenshtein, handling initials/middle names/order). Make/model:
  semantic. IDs (registration/chassis/engine): exact, post-normalization.
- **Fraud (stage 5), the hardest stage — be realistic:**
  - *Tampering:* Claude catches obvious edits (font mismatch, misalignment, copy-paste); pair with
    real forensics (Error Level Analysis, noise/JPEG artifacts, EXIF/metadata + editing-tool
    signatures). Strongest defense is issuer verification (DigiLocker / VAHAN / Sarathi), not
    forgery detection.
  - *Duplicates:* perceptual hashing (pHash) + image embeddings to catch reused photos across
    applications; exact-match checks on registration/chassis/DL/phone/device fingerprint across our
    own DB; a cross-application graph to catch organized rings.
  - *NCB fraud (motor-specific):* verify the claimed no-claim bonus against the previous insurer —
    a major leakage vector — rather than trusting the uploaded policy.

---

## 4. Decision-engine data model

Every stage writes a `Signal`. The decision engine reads the full set for an application and
produces a `Verdict`. This is the heart of the system and the source of explainability.

```jsonc
// Signal — one per check, many per application
{
  "id": "sig_...",
  "application_id": "app_...",
  "stage": "matching",              // intake|extraction|normalization|matching|fraud|...
  "name": "registration_number_match",
  "result": "pass",                 // pass | fail | inconclusive
  "score": 0.99,                    // 0..1, calibrated where possible
  "weight": "critical",             // critical | high | medium | low
  "evidence": {                     // human-readable + machine-checkable proof
    "claimed": "MH04AB1234",
    "extracted_rc": "MH04AB1234",
    "extracted_video_anpr": "MH04AB1234",
    "source": "rc_ocr+anpr"
  },
  "created_at": "..."
}
```

```jsonc
// Verdict — one per application, fully reconstructable from its Signals
{
  "application_id": "app_...",
  "verdict": "review",              // approve | reject | review
  "confidence": 0.78,
  "reasons": [                      // why — surfaced to user (sanitized) and reviewer (full)
    { "signal": "plate_video_vs_rc_mismatch", "detail": "video 1284 vs RC 1234" }
  ],
  "signals": ["sig_...", "sig_..."],// full audit trail
  "model_versions": { "claude": "claude-sonnet-4-6", "anpr": "...", "forensics": "..." },
  "decided_at": "...",
  "decided_by": "engine_v1"         // or reviewer id when human-decided
}
```

**Threshold logic (start conservative, widen as metrics earn it):**

- Any `critical` signal `fail` (e.g. confirmed forgery, hard ID mismatch, duplicate-photo across
  applicants) → **reject** (lean "reject pending review" early, to avoid false-positive customer loss).
- All `critical` + `high` signals `pass`, no `inconclusive`, overall confidence ≥ `T_approve` → **approve**.
- Everything else → **review**.

`T_approve` is tuned against labeled data (§9), not guessed. Raw LLM "confidence" is often
miscalibrated — calibrate before trusting it in thresholds.

---

## 5. Mapping the existing code

Today's `backend/src/services/claudeService.js` already implements the extraction/assessment
primitives. They become stage-2/stage-5 signal producers — minimal rewrite, mostly wrapping:

| Existing function | Becomes | Adds |
|-------------------|---------|------|
| `extractRC` | Extraction signal (vehicle identity) | per-field confidence; feeds matching |
| `extractDL` | Extraction signal (proposer KYC) | per-field confidence |
| `extractPrevPolicy` | Extraction signal (NCB/IDV) | + external NCB verification |
| `analyseInspectionPhoto` | Per-frame input to video aggregation | multi-frame aggregation layer |
| `analyseClaimPhoto` | (Claims module — out of scope for onboarding verification) | — |

New components to build around them: keyframe sampler + aggregator, ANPR integration,
normalization library, fuzzy/semantic matcher, forensics + pHash/embedding duplicate checks,
the signal store, the decision engine, the reviewer dashboard + copilot, and the audit log.

---

## 6. External integrations (parallel track — these have lead times)

These are the difference between "demo" and "production." None are open APIs — each needs formal
access/approval, so start the access process in parallel with the build.

- **DigiLocker** — authentic RC/DL (kills OCR error + tampering for those docs).
- **VAHAN / Parivahan** — RC verification against the national registry.
- **Sarathi** — DL verification.
- **Industry NCB / claims check** — verify claimed no-claim bonus.
- **Issuance partner API** — the licensed insurer/intermediary who turns an `approve` verdict into
  a bound policy + payment. This is the regulated boundary; we hand off, we don't issue.

---

## 7. Architecture & infrastructure (production)

The current POC (Postgres-blob storage, single web service) is fine for the prototype but not for
this. Production needs:

- **Durable object storage** for documents + video (S3 or equivalent) — replace the Postgres-blob
  `storageService.js`; the `uploadBuffer`/`getFile` interface stays, only the backend changes.
- **Async job queue** — the pipeline is multi-second to multi-minute; run it off the request path
  with a worker + queue, surface progress to the UI.
- **Signal store + immutable audit log** — append-only, tamper-evident; mandatory for any
  auto-decision (no black-box rejects).
- **Reviewer dashboard** — queue, dossier view, copilot summary, decision capture.
- **Secrets management** — `ANTHROPIC_API_KEY` and integration creds in a real secret store, not env
  files in the repo.

---

## 8. Security & privacy (DPDP Act + IRDAI cybersecurity)

You're handling licences, faces in video, and vehicle data — sensitive personal data. Design in,
don't bolt on:

- **Consent** captured and logged before processing; purpose limitation; retention limits with
  automated deletion.
- **Encryption** at rest and in transit; strict access controls; PII redaction in logs.
- **Auditability** of who accessed what.
- Even as a tech vendor, expect to align with **IRDAI's 2023 Information & Cyber Security
  Guidelines** when you integrate with insurers (they will require it of vendors), including
  breach-notification timelines.
- **Bias review** for any pricing/risk model that gets added later.

---

## 9. Testing with real documents (you asked for this explicitly)

Real documents are the only way to learn true OCR accuracy, name-match thresholds, and damage
detection behavior — but real docs mean real PII from day one. Set this up properly:

- **Secure, access-controlled test environment** — not a public demo URL.
- **Explicit consent** from anyone whose documents are used (start with your own team / a consented
  pilot group).
- **Labeled ground-truth set** — documents where you know the correct extracted values *and* the
  correct verdict — so accuracy is measured, not eyeballed.
- **Shadow mode first** — the engine produces a verdict but a human still makes the real call; compare
  engine vs human on real applications before any auto-decision goes live.
- **Track metrics continuously** — precision/recall of auto-approve and auto-reject, per-field
  extraction accuracy, false-positive rejection rate. Widen the auto lane only as these earn it.

---

## 10. Phased build plan (each phase testable on real documents)

1. **Phase 0 — foundations.** Object storage, job queue, signal store, audit log, consent capture.
2. **Phase 1 — extraction + normalization.** Wrap existing `claudeService` functions with per-field
   confidence; build the normalization library. *Test: extraction accuracy on the ground-truth set.*
3. **Phase 2 — matching.** Fuzzy + semantic + exact matchers; field-level match scores.
   *Test: match precision/recall on labeled claimed-vs-document pairs.*
4. **Phase 3 — video pipeline.** Keyframe sampler + aggregation, ANPR, plate↔RC cross-check,
   anti-spoof/continuity. *Test: damage + plate accuracy on real walk-around videos.*
5. **Phase 4 — fraud & tampering.** Forensics, pHash/embeddings, cross-application graph, external
   DB verification. *Test: known-tampered and known-duplicate sets.*
6. **Phase 5 — decision engine + reviewer dashboard.** Threshold logic, dossier, copilot.
   Run **shadow mode** here. *Test: engine-vs-human agreement on real applications.*
7. **Phase 6 — issuance integration.** Wire the `approve` handoff to the licensed partner. Gated on
   regulatory standing.

---

## 11. Additional AI opportunities (beyond core verification)

- **Underwriting:** risk-based dynamic pricing (ML over vehicle/location/usage/driver history),
  real-time guided-capture coaching, plain-language coverage explainer, renewal + churn prediction.
- **Deeper fraud:** staged-accident detection, damage-vs-cause consistency, repair-cost vs claim-amount
  checks, velocity/anomaly detection, garage-collusion patterns.
- **Customer experience:** conversational coverage/claims assistant (Anthropic API already wired),
  instant quote-by-photo, multilingual/vernacular intake, proactive claim-status notifications.
- **Operational efficiency:** the **reviewer copilot** (highest internal ROI — summarize, pinpoint,
  recommend), risk/value-based queue triage, automated QA auditing of AI *and* human decisions,
  drift/emerging-fraud analytics.

---

## 12. Open dependencies

- Regulatory standing decision (B2B vendor now → registration/sandbox later) — **confirm with a
  compliance professional.**
- Issuance partner identified and integrated.
- DigiLocker / VAHAN / Sarathi / NCB access approvals (parallel track).
- Labeled ground-truth dataset assembled (blocks meaningful accuracy testing).
