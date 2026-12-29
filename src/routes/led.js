const express = require('express');
const settings = require('../config');
const { ledConfig } = settings;
const { ledStates } = require('../state');
const { buildPatch } = require('../math');
const { updateWLEDPatch } = require('../wled');
const { getJob } = require('./control');
const router = express.Router();
router.post('/led/:side', async (req, res) => {
  const side = req.params.side, commands = req.body?.leds;
  if (!Object.hasOwn(ledConfig, side) || !Array.isArray(commands) || !commands.length || commands.length > ledConfig[side]) return res.status(400).json({ error: 'Côté ou liste de LEDs invalide.' });
  if (getJob()) return res.status(409).json({ error: 'Arrêtez l’animation en cours.' });
  if (commands.some(c => !c || !Number.isInteger(c.index) || c.index < 0 || c.index >= ledConfig[side] || typeof c.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(c.color))) return res.status(400).json({ error: 'Chaque LED doit avoir un index entier valide et une couleur #RRGGBB.' });
  try {
    const revision = settings.revision;
    await updateWLEDPatch(buildPatch(commands.map(c => ({ ...c, side }))));
    if (revision !== settings.revision) return res.status(409).json({ error: 'Configuration modifiée. Relancez la commande.' });
    for (const { index, color } of commands) ledStates[side][index] = { color };
    res.json({ message: `Updated ${side}`, count: commands.length });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
module.exports = router;
