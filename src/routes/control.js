const express = require('express');
const { readWled, send, exclusive, releaseWled } = require('../wled');
const router = express.Router();
let generation = 0;
let job = null;
function cancel() { generation++; job = null; }
function fingerprint(state) { return JSON.stringify(state); }
async function animate(frames, times, interval) {
  if (job) throw new Error('Une animation est déjà en cours. Arrêtez-la avant de continuer.');
  const token = ++generation;
  job = { startedAt: new Date().toISOString() };
  let expected, original, completed = false;
  try {
    original = (await readWled()).state;
    expected = fingerprint(original);
    for (let t = 0; t < times; t++) for (const frame of frames) {
      if (token !== generation) return;
      if (fingerprint((await readWled()).state) !== expected) return; // HA or WLED takes priority
      if (token !== generation) return;
      await frame();
      expected = fingerprint((await readWled()).state);
      await new Promise(resolve => setTimeout(resolve, interval));
    }
    completed = true;
    return true;
  } finally {
    try {
      if (completed && token === generation) await exclusive(async () => {
        if (token !== generation || fingerprint((await readWled()).state) !== expected) return;
        await send({ on: original.on, seg: original.seg.map(s => ({ id: s.id, on: s.on, frz: false })) });
      });
    } finally { if (token === generation) job = null; }
  }
}
router.get('/wled', async (req, res) => {
  try { res.json({ ...(await readWled()), job, configRevision: require('../config').revision }); }
  catch (e) { res.status(502).json({ error: `WLED indisponible : ${e.message}` }); }
});
router.post('/wled/control', async (req, res) => {
  const { on, brightness, preset } = req.body || {};
  if (on === undefined && brightness === undefined && preset === undefined) return res.status(400).json({ error: 'Commande vide.' });
  if (on !== undefined && typeof on !== 'boolean' || brightness !== undefined && (!Number.isInteger(brightness) || brightness < 1 || brightness > 255) || preset !== undefined && (!Number.isInteger(preset) || preset < 1 || preset > 250)) return res.status(400).json({ error: 'Paramètres WLED invalides.' });
  cancel();
  try {
    await exclusive(() => send({ ...(on !== undefined ? { on } : {}), ...(brightness !== undefined ? { bri: brightness } : {}), ...(preset !== undefined ? { ps: preset } : {}) }));
    res.json({ message: 'WLED mis à jour' });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
router.post('/wled/release', async (req, res) => {
  cancel();
  try { await releaseWled(); res.json({ message: 'Animations arrêtées, segments libérés pour WLED / Home Assistant.' }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
router.post('/animations/stop', async (req, res) => {
  cancel();
  try { await releaseWled(); res.json({ message: 'Animation arrêtée, effets WLED libérés.' }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
module.exports = { router, animate, cancel, getJob: () => job };
