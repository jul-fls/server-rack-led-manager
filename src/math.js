const settings = require('./config');
// src/math.js
const { config, ledConfig, sideOffsets, getSideOffsetCalib } = require('./config');

// local->global with reverse & absolute start (or fallback offset)
function toGlobalIndex(side, localIndex) {
  if (!config.common[side] || !Number.isInteger(localIndex) || localIndex < 0 || localIndex >= ledConfig[side]) throw new Error(`Invalid LED index on ${side}`);
  const { reverse, start } = config.common[side];
  const base = (typeof start === 'number') ? start : sideOffsets[side];
  const effectiveLocal = reverse ? (ledConfig[side] - 1 - localIndex) : localIndex;
  return base + effectiveLocal;
}

// build WLED patch from { side, index, color } pairs
function buildPatch(pairs) {
  const arr = [];
  for (const { side, index, color } of pairs) {
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid color: use #RRGGBB');
    const globalIndex = toGlobalIndex(side, index);
    arr.push(globalIndex, color.replace(/^#/, ''));
  }
  return { seg: { i: arr } };
}

// v (0..settings.CANONICAL_H-1) -> local float (0..len-1)
function vToLocalLinear(side, v) {
  const len = ledConfig[side];
  if (len <= 0) throw new Error(`Side "${side}" has no LEDs.`);
  if (!Number.isInteger(v) || v < 0 || v >= settings.CANONICAL_H) {
    throw new Error(`Vertical index ${v} out of range 0..${settings.CANONICAL_H-1}`);
  }
  return (v / Math.max(1, settings.CANONICAL_H - 1)) * (len - 1);
}

// final v->local (int) with side integer offset + clamp
function vToLocal(side, v) {
  const base = vToLocalLinear(side, v);
  const local = Math.round(base) + getSideOffsetCalib(side);
  return Math.max(0, Math.min(ledConfig[side] - 1, local));
}

// exact 1U => settings.RACK_UNIT_SIZE rows
function uToVertical(unum) {
  if (!Number.isInteger(unum) || unum < 1 || unum > settings.RACK_UNITS_COUNT) {
    throw new Error(`U number ${unum} out of range 1..${settings.RACK_UNITS_COUNT}`);
  }
  const vStart = (unum - 1) * settings.RACK_UNIT_SIZE;
  const vEnd = vStart + settings.RACK_UNIT_SIZE - 1;
  const cStart = Math.max(0, Math.min(settings.CANONICAL_H - 1, vStart));
  const cEnd   = Math.max(0, Math.min(settings.CANONICAL_H - 1, vEnd));
  return { vStart: cStart, vLength: cEnd - cStart + 1 };
}

module.exports = {
  toGlobalIndex,
  buildPatch,
  vToLocal,
  uToVertical
};
