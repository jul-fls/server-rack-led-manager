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
module.exports = router;
