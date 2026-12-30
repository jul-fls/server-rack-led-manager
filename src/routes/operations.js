const express = require('express');
const ops = require('../operations');
const { config } = require('../config');
const router = express.Router();
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'Impossible d’enregistrer l’état opérationnel.' }); } };
router.get('/operations', (req, res) => res.json(ops.snapshot()));
router.get('/equipment', (req, res) => res.json(config.equipments.map(eq => ({ ...eq, operation: ops.view(eq.id) }))));
router.get('/equipment/:id', wrap((req, res) => res.json({ ...ops.equipment(req.params.id), operation: ops.view(req.params.id) })));
router.put('/equipment/:id/maintenance', wrap(async (req, res) => {
  const before = ops.view(req.params.id);
  const operation = await ops.maintenance(req.params.id, req.body || {});
  res.json({ message: operation.maintenance.active ? 'Maintenance active jusqu’à désactivation manuelle ou API.' : 'Maintenance terminée.', operation, ...(before.maintenance.active !== operation.maintenance.active ? await ops.indicator(req.params.id, true) : {}) });
}));
router.put('/equipment/:id/alerts/:key', wrap(async (req, res) => {
  const before = ops.view(req.params.id);
  const operation = await ops.alert(req.params.id, req.params.key, req.body || {});
  res.json({ message: 'Alerte mise à jour.', operation, ...(before.status !== operation.status ? await ops.indicator(req.params.id) : {}) });
}));
router.post('/equipment/:id/telemetry', wrap(async (req, res) => {
  const before = ops.view(req.params.id);
  const operation = await ops.telemetry(req.params.id, req.body || {});
  res.json({ message: 'Télémétrie enregistrée.', operation, ...(before.status !== operation.status ? await ops.indicator(req.params.id) : {}) });
}));
router.post('/equipment-actions', wrap(async (req, res) => {
  const { ids, action, color = '#00ddaa', times = 3, interval = 350 } = req.body || {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => typeof id !== 'string') || !['light', 'identify'].includes(action) || !/^#[a-f0-9]{6}$/i.test(color) || !Number.isInteger(times) || times < 1 || times > 20 || !Number.isInteger(interval) || interval < 100 || interval > 5000) return res.status(400).json({ error: 'Sélection ou paramètres invalides.' });
  const equipments = [...new Set(ids)].map(id => ops.equipment(id));
  const { pairsFor, apply } = require('./rack'); const { normalizeSides } = require('../utils'); const { animate, getJob } = require('./control');
  if (getJob()) return res.status(409).json({ error: 'Arrêtez l’animation en cours.' });
  const pairs = equipments.flatMap(eq => pairsFor(eq.rack_units.map(u => u + (eq.rack_units.includes(0) ? 1 : 0)), normalizeSides(eq.side), color));
  if (action === 'light') { await apply(pairs); res.json({ message: `${equipments.length} équipement(s) éclairé(s).` }); }
  else { animate([() => apply(pairs), () => apply(pairs.map(p => ({ ...p, color: '#000000' })))], times, interval).catch(error => console.error('Bulk identify:', error.message)); res.status(202).json({ message: 'Repérage de la sélection lancé.' }); }
}));
module.exports = router;
