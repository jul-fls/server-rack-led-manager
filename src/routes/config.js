const express = require('express');
const settings = require('../config');
const { exclusive } = require('../wled');
const { getJob } = require('./control');
const { resetState } = require('../state');
const router = express.Router();
router.get('/config', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.attachment('racklight-config.json').type('json').send(JSON.stringify(settings.config, null, 2) + '\n');
});
router.post('/config', async (req, res) => {
  let value;
  try { value = settings.validateConfig(req.body); }
  catch (error) { return res.status(400).json({ error: error.message }); }
  try {
    await exclusive(() => {
      if (getJob()) { const error = new Error('Arrêtez l’animation avant d’importer une configuration.'); error.status = 409; throw error; }
      settings.saveConfig(value);
      resetState();
    });
    res.json({ message: 'Configuration importée et appliquée.', revision: settings.revision });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    res.status(500).json({ error: 'Impossible d’enregistrer la configuration. Vérifiez que le volume de configuration est accessible en écriture.' });
  }
});
async function mutateEquipment(req, res, operation) {
  try {
    let equipment;
    await exclusive(() => {
      const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
      if (getJob()) fail(409, 'Arrêtez l’animation avant de modifier la baie.');
      if (req.body?.revision !== undefined && req.body.revision !== settings.revision) fail(409, 'La configuration a changé. Actualisez la page avant de réessayer.');
      const next = structuredClone(settings.config);
      const index = next.equipments.findIndex(e => e.id === req.params.id);
      if (operation !== 'create' && index < 0) fail(404, 'Équipement inconnu.');
      if (operation === 'resize') {
        const { edge, delta, minU, maxU, revision } = req.body || {};
        if (!['top', 'bottom'].includes(edge) || ![delta, minU, maxU, revision].every(Number.isInteger)) fail(400, 'Redimensionnement invalide.');
        const eq = next.equipments[index];
        const unitsOf = e => [...new Set(e.rack_units.map(u => u + (e.rack_units.includes(0) ? 1 : 0)))];
        const old = unitsOf(eq);
        if (minU < 1 || maxU > settings.RACK_UNITS_COUNT || minU > maxU || maxU - minU + 1 > old.length || old.filter(u => u >= minU && u <= maxU).length !== maxU - minU + 1 || old.includes(minU - 1) || old.includes(maxU + 1)) fail(400, 'Plage de départ invalide.');
        const min = edge === 'bottom' ? minU + delta : minU;
        const max = edge === 'top' ? maxU + delta : maxU;
        if (min < 1 || max > settings.RACK_UNITS_COUNT || min > max) fail(400, 'La hauteur doit être au moins 1U et rester dans la baie.');
        const rest = old.filter(u => u < minU || u > maxU);
        const range = Array.from({ length: max - min + 1 }, (_, i) => min + i);
        if (rest.some(u => range.includes(u))) fail(409, 'Cette plage chevauche une autre partie du même équipement.');
        const { normalizeSides } = require('../utils');
        const sides = normalizeSides(eq.side);
        const units = [...rest, ...range].sort((a,b) => a-b);
        if (next.equipments.some((other, i) => i !== index && normalizeSides(other.side).some(side => sides.includes(side)) && unitsOf(other).some(u => units.includes(u)))) fail(409, 'Cet emplacement est déjà occupé sur ce côté.');
        equipment = { ...eq, rack_units: units }; next.equipments[index] = equipment;
      }
      else if (operation === 'move') {
        if (!Number.isInteger(req.body?.delta) || !Number.isInteger(req.body?.revision)) fail(400, 'Déplacement ou révision invalide.');
        const eq = next.equipments[index];
        const unitsOf = e => e.rack_units.map(u => u + (e.rack_units.includes(0) ? 1 : 0));
        const units = unitsOf(eq).map(u => u + req.body.delta);
        if (units.some(u => u < 1 || u > settings.RACK_UNITS_COUNT)) fail(400, 'L’équipement dépasse les limites de la baie.');
        const { normalizeSides } = require('../utils');
        if (req.body.side !== undefined && !['left', 'right', 'both'].includes(req.body.side)) fail(400, 'Côté invalide.');
        const sides = normalizeSides(req.body.side ?? eq.side);
        if (next.equipments.some((other, i) => i !== index && normalizeSides(other.side).some(side => sides.includes(side)) && unitsOf(other).some(u => units.includes(u)))) fail(409, 'Cet emplacement est déjà occupé sur ce côté.');
        equipment = { ...eq, rack_units: units, ...(req.body.side !== undefined ? { side: req.body.side } : {}) };
        next.equipments[index] = equipment;
      }
      else if (operation === 'delete') next.equipments.splice(index, 1);
      else {
        const input = req.body?.equipment;
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400, 'Équipement invalide.');
        equipment = operation === 'create' ? input : { ...next.equipments[index], ...input, id: req.params.id };
        if (typeof equipment.name !== 'string' || !equipment.name.trim()) fail(400, 'Le nom est obligatoire.');
        if (operation === 'create' && next.equipments.some(e => e.id === equipment.id)) fail(409, 'Cet identifiant existe déjà.');
        if (operation === 'create') next.equipments.push(equipment);
        else next.equipments[index] = equipment;
      }
      let validated;
      try { validated = settings.validateConfig(next); }
      catch (error) { error.status = 400; throw error; }
      settings.saveConfig(validated); resetState();
    });
    res.status(operation === 'create' ? 201 : 200).json({ message: operation === 'delete' ? 'Équipement supprimé de la baie.' : 'Équipement enregistré.', equipment, revision: settings.revision });
  } catch (error) {
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Impossible d’enregistrer la configuration.' });
  }
}
router.post('/equipment/:id/resize', (req, res) => mutateEquipment(req, res, 'resize'));
router.post('/equipment/:id/move', (req, res) => mutateEquipment(req, res, 'move'));
router.post('/equipment', (req, res) => mutateEquipment(req, res, 'create'));
router.put('/equipment/:id', (req, res) => mutateEquipment(req, res, 'update'));
router.delete('/equipment/:id', (req, res) => mutateEquipment(req, res, 'delete'));

module.exports = router;
