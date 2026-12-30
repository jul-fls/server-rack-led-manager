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
      if (operation === 'delete') next.equipments.splice(index, 1);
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
router.post('/equipment', (req, res) => mutateEquipment(req, res, 'create'));
router.put('/equipment/:id', (req, res) => mutateEquipment(req, res, 'update'));
router.delete('/equipment/:id', (req, res) => mutateEquipment(req, res, 'delete'));

module.exports = router;
