export interface ITARate {
  code: string;
  name: string;
  unit: string;
  dailyRate: number;
  amPeakRate: number;
  amInPercentage: number;
  pmPeakRate: number;
  pmInPercentage: number;
}

export const ITE_RATES: Record<string, ITARate> = {
  hospital: {
    code: "610",
    name: "Hospital",
    unit: "Beds",
    dailyRate: 13.22,
    amPeakRate: 0.9,
    amInPercentage: 68,
    pmPeakRate: 0.95,
    pmInPercentage: 42,
  },
  shopping_center: {
    code: "820",
    name: "Shopping Center",
    unit: "1,000 sq ft GLA",
    dailyRate: 37.75,
    amPeakRate: 0.94,
    amInPercentage: 62,
    pmPeakRate: 3.71,
    pmInPercentage: 49,
  },
  multifamily: {
    code: "220",
    name: "Multifamily Housing (Low-Rise)",
    unit: "Dwelling Units",
    dailyRate: 7.32,
    amPeakRate: 0.36,
    amInPercentage: 24,
    pmPeakRate: 0.44,
    pmInPercentage: 63,
  },
  office: {
    code: "710",
    name: "General Office Building",
    unit: "1,000 sq ft GFA",
    dailyRate: 9.74,
    amPeakRate: 1.16,
    amInPercentage: 88,
    pmPeakRate: 1.15,
    pmInPercentage: 17,
  },
  elementary_school: {
    code: "520",
    name: "Elementary School",
    unit: "Students",
    dailyRate: 2.27,
    amPeakRate: 0.45,
    amInPercentage: 55,
    pmPeakRate: 0.16,
    pmInPercentage: 49,
  },
};

function roundTrips(value: number) {
  const lower = Math.floor(value);
  return value - lower === 0.5 ? lower + (lower % 2) : Math.round(value);
}

export function calculateTrips(devType: string, quantity: number) {
  const rate = ITE_RATES[devType];
  if (!rate) return null;

  const daily = roundTrips(quantity * rate.dailyRate);

  const amPeak = roundTrips(quantity * rate.amPeakRate);
  const amIn = roundTrips(amPeak * (rate.amInPercentage / 100));
  const amOut = amPeak - amIn;

  const pmPeak = roundTrips(quantity * rate.pmPeakRate);
  const pmIn = roundTrips(pmPeak * (rate.pmInPercentage / 100));
  const pmOut = pmPeak - pmIn;

  return {
    rate,
    daily,
    amPeak,
    amIn,
    amOut,
    pmPeak,
    pmIn,
    pmOut,
    am: { total: amPeak, in: amIn, out: amOut },
    pm: { total: pmPeak, in: pmIn, out: pmOut },
  };
}
