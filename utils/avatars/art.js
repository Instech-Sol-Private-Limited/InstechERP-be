// What a person chose for their card. It is drawn into a picture on other people's screens, so only known words and plain
// numbers are ever kept.
const LOOKS = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'f1', 'f2', 'f3', 'f4', 's1', 's2'];
const BEFORE = { smith: 'm2', rafe: 'm4', theo: 'm3', omar: 'm5', iris: 'f1', noor: 'f2', sage: 'f4', amal: 's1' }; // the ready 3D avatars
const POINTS = { oval: 36, eyeL: 16, eyeR: 16, iris: 2, browL: 10, browR: 10, nose: 16, lipOut: 20, lipIn: 20 };

const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isInteger(n) && Math.abs(n) <= 4000);
const points = (list, exact, max) => (Array.isArray(list) && (exact ? list.length === exact : list.length >= 3 && list.length <= max) && list.every(isPoint) ? list.map(([x, y]) => [x, y]) : null);
const colour = (c) => (Array.isArray(c) && c.length === 3 && c.every((n) => Number.isFinite(n) && n >= 0 && n <= 255) ? c.map(Math.round) : null);
const outlines = (list) => (Array.isArray(list) && list.length <= 12 ? list.map((a) => points(a, 0, 600)) : [null]);

function cleanFace(f) {
  if (!f || f.v !== 2) return null;
  const face = { v: 2, skin: colour(f.skin), hairCol: colour(f.hairCol), hair: outlines(f.hair), back: outlines(f.back) };
  for (const [k, n] of Object.entries(POINTS)) face[k] = points(f[k], n);
  const complete = face.skin && ![...face.hair, ...face.back].includes(null) && Object.keys(POINTS).every((k) => face[k]);
  return complete ? face : null;
}

function cleanArt(a) {
  if (!a || typeof a !== 'object') return null;
  const one = (value, allowed) => (allowed.includes(value) ? value : undefined);
  const face = a.face ? cleanFace(a.face) : null;
  const look = face ? undefined : one(a.look, LOOKS);
  if (!face && !look) return null;
  const art = {
    face: face || undefined, look, skin: colour(a.skin) || undefined, hairCol: colour(a.hairCol) || undefined, build: one(a.build, ['slim', 'broad']),
    ...(face && { beard: one(a.beard, ['stubble', 'moustache', 'full']), glasses: one(a.glasses, ['round', 'square']), lashes: a.lashes ? true : undefined, scarf: a.scarf ? true : undefined, bald: a.bald ? true : undefined }),
  };
  return Object.fromEntries(Object.entries(art).filter(([, v]) => v !== undefined));
}

const artOf = (own) => own?.art || (BEFORE[own?.look] ? { look: BEFORE[own.look] } : null);

module.exports = { artOf, cleanArt };
