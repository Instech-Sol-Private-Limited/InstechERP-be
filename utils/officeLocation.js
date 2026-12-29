// The office location check for portal check-in and check-out. Positions are compared and
// then dropped; they are not saved.
const AttendanceSetting = require('../models/AttendanceSetting');

const EARTH = 6371000; // metres
const TOO_VAGUE = 500; // a position less exact than this cannot show whether someone is at the office
const ALLOWANCE = 100; // how much of the phone's own uncertainty counts in the person's favour

const isNumber = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

function metresBetween(a, b) {
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

const officeFor = async (owner) => (await AttendanceSetting.findOne({ owner })) || new AttendanceSetting({ owner });

// The office this employee has to be at, or null when they can check in from anywhere.
async function requiredOffice(employee) {
  if (employee.worksRemotely) return null;
  const office = await officeFor(employee.owner);
  return office.officeOnly ? office : null;
}

// Why this position is not accepted, or an empty string when it is.
function locationProblem(office, { latitude, longitude, accuracy } = {}) {
  if (!isNumber(latitude, 90) || !isNumber(longitude, 180)) return 'Allow location access to check in or out.';
  const uncertainty = isNumber(accuracy, Infinity) && accuracy >= 0 ? accuracy : Infinity;
  if (uncertainty > TOO_VAGUE) return 'Your location is not exact enough. Turn on Wi-Fi or GPS, or use your phone.';
  const away = metresBetween(office, { latitude, longitude });
  if (away - Math.min(uncertainty, ALLOWANCE) <= office.radius) return '';
  return `You are about ${away < 1000 ? `${Math.round(away / 10) * 10} m` : `${(away / 1000).toFixed(1)} km`} from the office. Check in and out at the office.`;
}

module.exports = { officeFor, requiredOffice, locationProblem };
