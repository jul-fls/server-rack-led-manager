const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { randomUUID } = require('crypto');
const events = new EventEmitter();
const CONFIG_PATH = process.env.LED_CONFIG_PATH || path.resolve('./led_strip_config.json');
const SIDES = ['left', 'top', 'right', 'bottom'];
const config = {};
const ledConfig = {};
const sideOffsets = {};
let revision = 0;
function validateConfig(input) {
  const value = JSON.parse(JSON.stringify(input));
  function object(v) { return v && typeof v === 'object' && !Array.isArray(v); }
  function integer(v, min, max, label) {
    if (!Number.isInteger(v) || v < min || v > max) throw new Error(`${label} : entier attendu entre ${min} et ${max}.`);
  }
  function checkKeys(v) {
    if (!v || typeof v !== 'object') return;
    for (const key of Object.keys(v)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error(`Clé non autorisée : ${key}`);
      checkKeys(v[key]);
    }
  }
  checkKeys(value);
  if (!object(value) || !object(value.common)) throw new Error('La configuration doit contenir un objet common.');
  const common = value.common;
  common.rack_units_count ??= 42;
  common.rack_unit_size ??= 3;
  integer(common.rack_units_count, 1, 1000, 'common.rack_units_count');
  integer(common.rack_unit_size, 1, 1000, 'common.rack_unit_size');
  let nextStart = 0;
  for (const side of SIDES) {
    const s = common[side];
    if (!object(s)) throw new Error(`common.${side} manquant.`);
    integer(s.length, 1, 16384, `common.${side}.length`);
    s.start ??= nextStart;
    integer(s.start, 0, 65535 - s.length, `common.${side}.start`);
    nextStart = s.start + s.length;
    s.reverse ??= false;
    if (typeof s.reverse !== 'boolean') throw new Error(`common.${side}.reverse doit être un booléen.`);
    s.calibration ??= { offset: 0 };
    if (!object(s.calibration)) throw new Error(`common.${side}.calibration doit être un objet.`);
    s.calibration.offset ??= 0;
    integer(s.calibration.offset, -65535, 65535, `common.${side}.calibration.offset`);
  }
  if (common.wled !== undefined && (!object(common.wled) || typeof common.wled.ip !== 'string' || !common.wled.ip.trim())) throw new Error('common.wled.ip doit contenir une adresse.');
  value.equipments ??= [];
  if (!Array.isArray(value.equipments) || value.equipments.length > 1000) throw new Error('equipments doit être un tableau de 1000 éléments maximum.');
  const ids = new Set();
  for (const eq of value.equipments) {
    if (!object(eq) || typeof eq.id !== 'string' || !eq.id.trim() || eq.id.length > 128 || ids.has(eq.id)) throw new Error('Chaque équipement doit avoir un id unique non vide (128 caractères maximum).');
    ids.add(eq.id);
    require('./metadata').validateMetadata(eq);
    if (eq.name !== undefined && (typeof eq.name !== 'string' || eq.name.length > 256)) throw new Error(`Nom invalide pour ${eq.id}.`);
    if (!Array.isArray(eq.rack_units) || !eq.rack_units.length || eq.rack_units.length > common.rack_units_count) throw new Error(`rack_units invalide pour ${eq.id}.`);
    const zero = eq.rack_units.includes(0);
    for (const u of eq.rack_units) integer(u, zero ? 0 : 1, common.rack_units_count - (zero ? 1 : 0), `${eq.id}.rack_units`);
    if (eq.side !== undefined) {
      const valid = Array.isArray(eq.side) ? eq.side.length > 0 && eq.side.every(s => ['left', 'right'].includes(s)) : ['left', 'right', 'both'].includes(eq.side);
      if (!valid) throw new Error(`Côté invalide pour ${eq.id}.`);
    }
  }
  if (Buffer.byteLength(JSON.stringify(value, null, 2) + '\n') > 128 * 1024) throw new Error('La configuration complète dépasse la limite de 128 Ko.');
  return value;
}
function applyConfig(value) {
  for (const key of Object.keys(config)) delete config[key];
  Object.assign(config, value);
  let offset = 0;
  for (const side of SIDES) {
    ledConfig[side] = config.common[side].length;
    sideOffsets[side] = offset;
    offset += ledConfig[side];
  }
  revision++;
  events.emit('change');
}
function saveConfig(input) {
  const value = validateConfig(input);
  const temporary = `${CONFIG_PATH}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(temporary, CONFIG_PATH);
  } catch (error) {
    // Remove only the temporary file belonging to this attempted write.
    if (error.code !== 'EEXIST') { try { fs.unlinkSync(temporary); } catch {} }
    throw error;
  }
  applyConfig(value);
}
applyConfig(validateConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, ''))));
module.exports = {
  CONFIG_PATH, config, SIDES, ledConfig, sideOffsets, validateConfig, saveConfig, events,
  getSideOffsetCalib: side => config.common[side].calibration.offset,
  get RACK_UNIT_SIZE() { return config.common.rack_unit_size; },
  get RACK_UNITS_COUNT() { return config.common.rack_units_count; },
  get CANONICAL_H() { return config.common.rack_units_count * config.common.rack_unit_size; },
  get revision() { return revision; }
};
