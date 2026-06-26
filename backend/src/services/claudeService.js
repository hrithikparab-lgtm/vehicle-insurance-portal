/**
 * Claude API service — replaces Bedrock entirely.
 * Uses api.anthropic.com directly via fetch (no SDK needed).
 *
 * Required env var:
 *   ANTHROPIC_API_KEY  — set this in Render dashboard
 *
 * Same prompts, same JSON output as before — only the transport changed.
 */

const API_URL = "https://api.anthropic.com/v1/messages";
const MODEL   = "claude-sonnet-4-6";

function assertConfigured() {
  if (!process.env.ANTHROPIC_API_KEY) {
    const err = new Error(
      "Claude API not configured — add ANTHROPIC_API_KEY in Render dashboard."
    );
    err.code = "CLAUDE_NOT_CONFIGURED";
    throw err;
  }
}

/** Call Claude vision with an image buffer + prompt, return raw text. */
async function invokeVision(prompt, imageBuffer, mediaType) {
  assertConfigured();

  const body = {
    model: MODEL,
    max_tokens: 1500,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: mediaType,
              data: imageBuffer.toString("base64"),
            },
          },
          { type: "text", text: prompt },
        ],
      },
    ],
  };

  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Claude API error ${res.status}: ${err}`);
  }

  const data = await res.json();
  return (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}

/** Strip ```json fences and parse. */
function parseJSON(text) {
  const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    return { _raw: text, _parseError: true };
  }
}

// ── Prompts ────────────────────────────────────────────────────────────────

const RC_PROMPT = `You are reading an Indian vehicle Registration Certificate (RC).
Extract these fields and respond with ONLY a JSON object, no other text:
{
  "registration_number": string|null,
  "owner_name": string|null,
  "make": string|null,
  "model": string|null,
  "fuel_type": string|null,
  "engine_cc": number|null,
  "chassis_number": string|null,
  "engine_number": string|null,
  "registration_date": "YYYY-MM-DD"|null,
  "vehicle_class": string|null
}
If a field is not visible, use null. Do not guess.`;

const DL_PROMPT = `You are reading an Indian Driving Licence.
Extract these fields and respond with ONLY a JSON object, no other text:
{
  "name": string|null,
  "dl_number": string|null,
  "date_of_birth": "YYYY-MM-DD"|null,
  "valid_till": "YYYY-MM-DD"|null,
  "vehicle_classes": string[]|null
}
If a field is not visible, use null. Do not guess.`;

const PREV_POLICY_PROMPT = `You are reading a previous motor insurance policy document.
Extract these fields and respond with ONLY a JSON object, no other text:
{
  "policy_number": string|null,
  "insurer": string|null,
  "idv": number|null,
  "ncb_percent": number|null,
  "expiry_date": "YYYY-MM-DD"|null,
  "claims_in_last_year": number|null
}
If a field is not visible, use null. Do not guess.`;

const INSPECTION_PROMPT = `You are a vehicle inspection assistant analysing a photo of a vehicle.
Identify any visible pre-existing damage: dents, scratches, cracks, rust, broken parts.
Respond with ONLY a JSON object, no other text:
{
  "view": "front"|"rear"|"left"|"right"|"dashboard"|"odometer"|"unknown",
  "damage_detected": boolean,
  "damages": [{ "type": string, "location": string, "severity": "minor"|"moderate"|"severe" }],
  "overall_condition": "good"|"fair"|"poor",
  "notes": string
}`;

const CLAIM_PROMPT = `You are a motor claims assessment assistant analysing an accident damage photo.
Assess the visible damage and respond with ONLY a JSON object, no other text:
{
  "severity": "minor"|"moderate"|"major"|"total_loss",
  "affected_parts": string[],
  "repair_likely": "panel_repair"|"part_replacement"|"structural"|"unclear",
  "fraud_flags": string[],
  "notes": string
}
For fraud_flags, note anything suspicious. If none, use an empty array.`;

// ── Public functions ───────────────────────────────────────────────────────

async function extractRC(imageBuffer, mediaType) {
  return parseJSON(await invokeVision(RC_PROMPT, imageBuffer, mediaType));
}
async function extractDL(imageBuffer, mediaType) {
  return parseJSON(await invokeVision(DL_PROMPT, imageBuffer, mediaType));
}
async function extractPrevPolicy(imageBuffer, mediaType) {
  return parseJSON(await invokeVision(PREV_POLICY_PROMPT, imageBuffer, mediaType));
}
async function analyseInspectionPhoto(imageBuffer, mediaType) {
  return parseJSON(await invokeVision(INSPECTION_PROMPT, imageBuffer, mediaType));
}
async function analyseClaimPhoto(imageBuffer, mediaType) {
  return parseJSON(await invokeVision(CLAIM_PROMPT, imageBuffer, mediaType));
}

module.exports = {
  extractRC,
  extractDL,
  extractPrevPolicy,
  analyseInspectionPhoto,
  analyseClaimPhoto,
  assertConfigured,
};
