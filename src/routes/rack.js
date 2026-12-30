const settings = require('../config');
const express = require('express');
const { config, SIDES, ledConfig } = require('../config');
const { uToVertical, vToLocal, buildPatch } = require('../math');
const { updateWLEDPatch } = require('../wled');
const { normalizeSides } = require('../utils');
const { animate, cancel, getJob } = require('./control');
const router = express.Router();
function unitsFor(value) {
  if (!/^\d+(?:-\d+)?$/.test(value)) throw new Error('Utilisez un numéro U ou une plage, par exemple 12-16.');
  let [a, b = a] = value.split('-').map(Number);
  if (a > b) [a, b] = [b, a];
  uToVertical(a); uToVertical(b);
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}
function pairsFor(units, sides, color) {
  const pairs = new Map();
  for (const u of units) {
    const { vStart, vLength } = uToVertical(u);
    for (const side of sides) for (let d = 0; d < vLength; d++) {
      const index = vToLocal(side, vStart + d);
      pairs.set(`${side}:${index}`, { side, index, color });
    }
  }
  return [...pairs.values()];
}
async function apply(pairs) {
  const revision = settings.revision;
  await updateWLEDPatch(buildPatch(pairs));
  if (revision !== settings.revision) return;
  const { ledStates } = require('../state');
  for (const p of pairs) ledStates[p.side][p.index] = { color: p.color };
}
function validate(req, res, next) {
  const { color, times, interval, pauseBetweenUnits } = req.body || {};
  if (color !== undefined && !/^#[0-9a-f]{6}$/i.test(color)) return res.status(400).json({ error: 'Couleur attendue : #RRGGBB.' });
  if (times !== undefined && (!Number.isInteger(times) || times < 1 || times > 20) || interval !== undefined && (!Number.isInteger(interval) || interval < 100 || interval > 5000) || pauseBetweenUnits !== undefined && (!Number.isInteger(pauseBetweenUnits) || pauseBetweenUnits < 0 || pauseBetweenUnits > 5000)) return res.status(400).json({ error: 'Animation : 1–20 répétitions, intervalle 100–5000 ms, pause 0–5000 ms.' });
  next();
}
router.use(validate);
async function action(req, res, units, sides, blink) {
  if (!blink && !req.body?.color) return res.status(400).json({ error: 'Couleur requise : #RRGGBB.' });
  const { color = '#00ddaa', times = 3, interval = 350 } = req.body;
  const pairs = pairsFor(units, sides, color);
  if (getJob()) return res.status(409).json({ error: 'Une animation est en cours. Arrêtez-la d’abord.' });
  if (blink) {
    const frames = [() => apply(pairs), () => apply(pairs.map(p => ({ ...p, color: '#000000' })))];
    animate(frames, times, interval).catch(e => console.error('Animation:', e.message));
    return res.status(202).json({ message: 'Repérage lancé. Arrêtable à tout moment ; une modification externe interrompt la séquence.' });
  }
  cancel(); await apply(pairs); res.json({ message: `${units.length} unité(s) éclairée(s)`, units, sides });
}
for (const suffix of ['', '/blink']) {
  router.post('/rack-unit-u/range/:range' + suffix, async (req, res) => {
    try { await action(req, res, unitsFor(req.params.range), ['left', 'right'], !!suffix); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });
  router.post('/rack-unit-u/:unum' + suffix, async (req, res) => {
    try { await action(req, res, unitsFor(req.params.unum), ['left', 'right'], !!suffix); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });
  router.post('/equipment/:id' + suffix, async (req, res) => {
    const eq = config.equipments?.find(e => e.id === req.params.id);
    if (!eq) return res.status(404).json({ error: 'Équipement inconnu.' });
    try {
      const zero = eq.rack_units.includes(0);
      await action(req, res, eq.rack_units.map(u => u + (zero ? 1 : 0)), normalizeSides(eq.side), !!suffix);
    } catch (e) { res.status(400).json({ error: e.message }); }
  });
}
for (const [route, color] of [['clear', '#000000'], ['reset', '#ffffff']]) router.post('/' + route, async (req, res) => {
  if (getJob()) return res.status(409).json({ error: 'Arrêtez l’animation en cours.' });
  try { await apply(SIDES.flatMap(side => Array.from({ length: ledConfig[side] }, (_, index) => ({ side, index, color })))); res.json({ message: route === 'clear' ? 'Baie effacée' : 'Éclairage blanc appliqué' }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
router.post('/test/side/:side', async (req, res) => {
  const side = req.params.side;
  if (!SIDES.includes(side)) return res.status(400).json({ error: 'Côté invalide.' });
  if (getJob()) return res.status(409).json({ error: 'Arrêtez l’animation en cours.' });
  try {
    await apply(Array.from({ length: ledConfig[side] }, (_, index) => ({ side, index, color: index === 0 ? '#0000ff' : index === ledConfig[side] - 1 ? '#ff0000' : '#00ff00' })));
    res.json({ message: 'Début bleu · milieu vert · fin rouge' });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
router.post('/test/scan-u', (req, res) => {
  try {
    const { from = settings.RACK_UNITS_COUNT, to = 1, interval = 250, times = 3 } = req.body;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < to) throw new Error('Bornes de balayage invalides.');
    uToVertical(from); uToVertical(to);
    if (getJob()) return res.status(409).json({ error: 'Une animation est déjà en cours.' });
    const frames = [];
    for (let u = from; u >= to; u--) for (let t = 0; t < times; t++) {
      frames.push(() => apply(pairsFor([u], ['left', 'right'], '#00ddaa')));
      frames.push(() => apply(pairsFor([u], ['left', 'right'], '#000000')));
    }
    animate(frames, 1, interval).catch(e => console.error('Scan:', e.message));
    res.status(202).json({ message: 'Balayage lancé' });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
module.exports = { router, unitsFor, pairsFor, validate, apply };
