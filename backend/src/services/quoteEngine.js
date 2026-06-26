/**
 * Quote engine — calculates a full motor insurance premium breakdown
 * from vehicle details, using the reference rates in config/rates.js.
 *
 * Pure functions, no DB or network dependency, so this is easy to unit test
 * and the rate card can be swapped without touching this logic.
 */

const {
  TP_PRIVATE_CAR,
  TP_TWO_WHEELER,
  TP_COMMERCIAL_GOODS,
  OD_BASE_RATE,
  IDV_DEPRECIATION,
  NCB_SLABS,
  ADDONS,
  VOLUNTARY_DEDUCTIBLE,
  GST_RATE,
} = require("../config/rates");

const round = (n) => Math.round(n * 100) / 100;

/** Months elapsed between registration date and today. */
function ageInMonths(registrationDate) {
  const reg = new Date(registrationDate);
  const now = new Date();
  return (now.getFullYear() - reg.getFullYear()) * 12 + (now.getMonth() - reg.getMonth());
}

/** Compute IDV from ex-showroom price and vehicle age via depreciation grid. */
function computeIDV(exShowroomPrice, registrationDate) {
  const months = ageInMonths(registrationDate);
  const slab = IDV_DEPRECIATION.find((s) => months <= s.maxMonths);
  const idv = exShowroomPrice * (1 - slab.deprec);
  return { idv: round(idv), depreciation: slab.deprec, ageMonths: months };
}

/** Look up the regulator-fixed third-party premium. */
function getTPPremium({ vehicleClass, engineCC, grossVehicleWeight }) {
  if (vehicleClass === "two_wheeler") {
    return TP_TWO_WHEELER.find((s) => engineCC <= s.maxCC).premium;
  }
  if (vehicleClass === "commercial") {
    return TP_COMMERCIAL_GOODS.find((s) => grossVehicleWeight <= s.maxGVW).premium;
  }
  // default: private_car
  return TP_PRIVATE_CAR.find((s) => engineCC <= s.maxCC).premium;
}

/** NCB discount fraction for a given number of claim-free years. */
function getNCBDiscount(claimFreeYears) {
  const capped = Math.min(claimFreeYears || 0, 5);
  return NCB_SLABS.find((s) => s.claimFreeYears === capped).discount;
}

/** Voluntary deductible discount fraction. */
function getVoluntaryDeductibleDiscount(amount) {
  const match = [...VOLUNTARY_DEDUCTIBLE]
    .reverse()
    .find((v) => (amount || 0) >= v.amount);
  return match ? match.discount : 0;
}

/**
 * Main entry point.
 * @param {object} input
 *   vehicleClass: 'private_car' | 'two_wheeler' | 'commercial'
 *   coverageType: 'third_party' | 'comprehensive'
 *   engineCC, grossVehicleWeight, exShowroomPrice, registrationDate
 *   claimFreeYears, voluntaryDeductible, addons: string[]
 */
function calculateQuote(input) {
  const {
    vehicleClass = "private_car",
    coverageType = "comprehensive",
    engineCC = 0,
    grossVehicleWeight = 0,
    exShowroomPrice = 0,
    registrationDate,
    claimFreeYears = 0,
    voluntaryDeductible = 0,
    addons = [],
  } = input;

  const tpPremium = getTPPremium({ vehicleClass, engineCC, grossVehicleWeight });

  // Third-party only — no OD component, no IDV.
  if (coverageType === "third_party") {
    const netPremium = tpPremium;
    const gst = round(netPremium * GST_RATE);
    return {
      coverageType,
      idv: 0,
      breakdown: {
        thirdPartyPremium: tpPremium,
        ownDamagePremium: 0,
        ncbDiscount: 0,
        voluntaryDeductibleDiscount: 0,
        addonPremium: 0,
      },
      addonDetail: [],
      netPremium: round(netPremium),
      gst,
      totalPremium: round(netPremium + gst),
    };
  }

  // Comprehensive — TP + OD with adjustments.
  const { idv, depreciation, ageMonths } = computeIDV(exShowroomPrice, registrationDate);

  const baseRate = OD_BASE_RATE[vehicleClass] ?? OD_BASE_RATE.private_car;
  const baseOD = idv * baseRate;

  const ncbDiscountRate = getNCBDiscount(claimFreeYears);
  const volDeductibleRate = getVoluntaryDeductibleDiscount(voluntaryDeductible);

  // Discounts apply to base OD premium.
  const ncbDiscount = baseOD * ncbDiscountRate;
  const volDeductibleDiscount = baseOD * volDeductibleRate;
  const ownDamagePremium = baseOD - ncbDiscount - volDeductibleDiscount;

  // Add-ons priced on IDV or flat.
  const addonDetail = addons
    .filter((key) => ADDONS[key])
    .map((key) => {
      const a = ADDONS[key];
      const premium = a.flat != null ? a.flat : round(idv * a.rateOfIDV);
      return { key, label: a.label, premium };
    });
  const addonPremium = addonDetail.reduce((sum, a) => sum + a.premium, 0);

  const netPremium = tpPremium + ownDamagePremium + addonPremium;
  const gst = round(netPremium * GST_RATE);

  return {
    coverageType,
    idv,
    idvDepreciation: depreciation,
    vehicleAgeMonths: ageMonths,
    breakdown: {
      thirdPartyPremium: round(tpPremium),
      baseOwnDamagePremium: round(baseOD),
      ncbDiscountRate,
      ncbDiscount: round(ncbDiscount),
      voluntaryDeductibleDiscountRate: volDeductibleRate,
      voluntaryDeductibleDiscount: round(volDeductibleDiscount),
      ownDamagePremium: round(ownDamagePremium),
      addonPremium: round(addonPremium),
    },
    addonDetail,
    netPremium: round(netPremium),
    gst,
    totalPremium: round(netPremium + gst),
  };
}

module.exports = {
  calculateQuote,
  computeIDV,
  getTPPremium,
  getNCBDiscount,
  ageInMonths,
};
