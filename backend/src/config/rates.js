/**
 * IRDAI-based reference rates for Phase 1 POC.
 *
 * NOTE: These are PLACEHOLDER reference rates modelled on the IRDAI
 * motor third-party tariff structure and typical own-damage base rates.
 * They are NOT a live insurer rate card. When the client provides their
 * real rate tables, replace the values in this file only — the calculation
 * logic in services/quoteEngine.js does not need to change.
 *
 * Third Party (TP) premiums are regulator-fixed and slab-based on engine CC
 * (for private cars) or CC (for two-wheelers). Own Damage (OD) is a base
 * rate applied to IDV, then adjusted by age, NCB, add-ons, etc.
 */

// --- Third Party annual premium slabs (private cars), by engine CC ---
// Reference figures modelled on the published motor TP tariff structure.
const TP_PRIVATE_CAR = [
  { maxCC: 1000, premium: 2094 },
  { maxCC: 1500, premium: 3416 },
  { maxCC: Infinity, premium: 7897 },
];

// --- Third Party annual premium slabs (two-wheelers), by engine CC ---
const TP_TWO_WHEELER = [
  { maxCC: 75, premium: 538 },
  { maxCC: 150, premium: 714 },
  { maxCC: 350, premium: 1366 },
  { maxCC: Infinity, premium: 2804 },
];

// --- Third Party (goods-carrying commercial vehicles), by GVW (kg) ---
// Simplified slabs for POC.
const TP_COMMERCIAL_GOODS = [
  { maxGVW: 7500, premium: 16049 },
  { maxGVW: 12000, premium: 27186 },
  { maxGVW: 20000, premium: 35313 },
  { maxGVW: 40000, premium: 43950 },
  { maxGVW: Infinity, premium: 44242 },
];

// --- Own Damage base rate (% of IDV) by vehicle class ---
// Applied to IDV to get base OD premium before adjustments.
const OD_BASE_RATE = {
  private_car: 0.0283,   // ~2.83% of IDV
  two_wheeler: 0.0150,   // ~1.50% of IDV
  commercial: 0.0350,    // ~3.50% of IDV
};

// --- IDV depreciation schedule (% to deduct from showroom/ex-invoice price) ---
// Per IRDAI standard depreciation grid for arriving at IDV.
const IDV_DEPRECIATION = [
  { maxMonths: 6, deprec: 0.05 },
  { maxMonths: 12, deprec: 0.15 },
  { maxMonths: 24, deprec: 0.20 },
  { maxMonths: 36, deprec: 0.30 },
  { maxMonths: 48, deprec: 0.40 },
  { maxMonths: 60, deprec: 0.50 },
  // Beyond 5 years IDV is mutually agreed; we apply a steeper notional rate.
  { maxMonths: Infinity, deprec: 0.60 },
];

// --- No Claim Bonus slabs (discount on OD premium) by consecutive claim-free years ---
const NCB_SLABS = [
  { claimFreeYears: 0, discount: 0.00 },
  { claimFreeYears: 1, discount: 0.20 },
  { claimFreeYears: 2, discount: 0.25 },
  { claimFreeYears: 3, discount: 0.35 },
  { claimFreeYears: 4, discount: 0.45 },
  { claimFreeYears: 5, discount: 0.50 },
];

// --- Add-on covers: premium as % of IDV (POC reference values) ---
const ADDONS = {
  zero_depreciation: { label: "Zero Depreciation", rateOfIDV: 0.0015 },
  engine_protection: { label: "Engine Protection", rateOfIDV: 0.0010 },
  roadside_assistance: { label: "Roadside Assistance", flat: 199 },
  return_to_invoice: { label: "Return to Invoice", rateOfIDV: 0.0010 },
  ncb_protect: { label: "NCB Protect", flat: 350 },
};

// --- Voluntary deductible discount on OD premium ---
const VOLUNTARY_DEDUCTIBLE = [
  { amount: 0, discount: 0.00 },
  { amount: 2500, discount: 0.15 },
  { amount: 5000, discount: 0.20 },
  { amount: 7500, discount: 0.25 },
  { amount: 15000, discount: 0.35 },
];

// GST on insurance premium
const GST_RATE = 0.18;

module.exports = {
  TP_PRIVATE_CAR,
  TP_TWO_WHEELER,
  TP_COMMERCIAL_GOODS,
  OD_BASE_RATE,
  IDV_DEPRECIATION,
  NCB_SLABS,
  ADDONS,
  VOLUNTARY_DEDUCTIBLE,
  GST_RATE,
};
