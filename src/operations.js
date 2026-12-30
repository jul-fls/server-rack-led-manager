const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const settings = require('./config');
const STATE_PATH = process.env.OPERATIONS_PATH || path.join(path.dirname(settings.CONFIG_PATH), 'operations.json');
let records = new Map(), events = [];
if (fs.existsSync(STATE_PATH)) {
  const saved = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  if (!Array.isArray(saved.records) || !Array.isArray(saved.events)) throw new Error('Invalid operations state file');
  records = new Map(saved.records.map(record => [record.id, record])); events = saved.events.slice(-200);
}
let tail = Promise.resolve();
const defaults = { temperature: 80, disk: 90, ram: 90, cpu: 95 };
function equipment(id) { const eq = settings.config.equipments.find(eq => eq.id === id); if (!eq) throw Object.assign(new Error('Équipement inconnu.'), { status: 404 }); return eq; }
function blank(id) { return { id, maintenance: { active: false, note: '' }, alerts: [], metrics: {}, online: null, pingFailures: 0 }; }
function record(id) { return records.get(id) || blank(id); }
function view(id) {
  const eq = equipment(id), r = structuredClone(record(id));
  const staleSeconds = eq.monitor?.staleSeconds || 300;
  const stale = r.metricsAt && Date.now() - Date.parse(r.metricsAt) > staleSeconds * 1000;
  if (stale) r.alerts.push({ key: 'telemetry-stale', source: 'monitor', severity: 'warning', message: 'Télémétrie périmée', at: r.metricsAt });
  r.status = r.maintenance.active ? 'maintenance' : r.alerts.some(a => a.severity === 'critical') ? 'critical' : r.alerts.length ? 'warning' : r.online === false ? 'offline' : r.online === true ? 'online' : 'unknown';
  return r;
}
function snapshot() { return { equipments: settings.config.equipments.map(eq => view(eq.id)), events: events.slice().reverse() }; }
function commit(id, change, message) {
  const result = tail.then(() => {
    equipment(id);
    const next = new Map(records); const value = structuredClone(record(id));
    change(value); value.updatedAt = new Date().toISOString(); next.set(id, value);
    // Deleted equipment state is discarded when the next operation is saved.
    const ids = new Set(settings.config.equipments.map(eq => eq.id));
    for (const key of next.keys()) if (!ids.has(key)) next.delete(key);
    const history = [...events, { id: randomUUID(), equipmentId: id, message, at: value.updatedAt }].slice(-200);
    const tmp = `${STATE_PATH}.${randomUUID()}.tmp`;
    try { fs.writeFileSync(tmp, JSON.stringify({ records: [...next.values()], events: history }), { flag: 'wx' }); fs.renameSync(tmp, STATE_PATH); }
    catch (error) { try { fs.unlinkSync(tmp); } catch {} throw error; }
    records = next; events = history; return view(id);
  });
  tail = result.catch(() => {}); return result;
}
function requireText(value, max, label) { if (typeof value !== 'string' || value.length > max) throw Object.assign(new Error(`${label} invalide.`), { status: 400 }); return value; }
function setAlert(r, key, active, severity, message, source) {
  const previous = r.alerts.find(a => a.key === key && a.source === source);
  r.alerts = r.alerts.filter(a => a.key !== key || a.source !== source);
  if (active) r.alerts.push({ key, source, severity, message, at: previous?.at || new Date().toISOString() });
  if (r.alerts.length > 100) throw Object.assign(new Error('Trop d’alertes actives.'), { status: 400 });
}
async function maintenance(id, input) {
  if (typeof input.active !== 'boolean') throw Object.assign(new Error('active doit être un booléen.'), { status: 400 });
  const note = requireText(input.note ?? '', 1000, 'Note');
  return commit(id, r => { r.maintenance = { active: input.active, note, since: input.active ? r.maintenance.since || new Date().toISOString() : null }; }, input.active ? 'Maintenance activée' : 'Maintenance terminée');
}
async function alert(id, key, input) {
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(key) || typeof input.active !== 'boolean' || !['warning', 'critical'].includes(input.severity ?? 'warning')) throw Object.assign(new Error('Alerte invalide.'), { status: 400 });
  const source = requireText(input.source || 'external', 64, 'Source');
  if (source === 'monitor') throw Object.assign(new Error('La source monitor est réservée.'), { status: 400 });
  const message = requireText(input.message || key, 1000, 'Message');
  return commit(id, r => setAlert(r, key, input.active, input.severity || 'warning', message, source), input.active ? `Alerte : ${key}` : `Résolution : ${key}`);
}
async function telemetry(id, input) {
  const eq = equipment(id);
  if (!input.metrics || typeof input.metrics !== 'object' || Array.isArray(input.metrics)) throw Object.assign(new Error('metrics doit être un objet.'), { status: 400 });
  const metrics = {};
  for (const [key, value] of Object.entries(input.metrics)) {
    if (['cpu', 'ram', 'disk', 'temperature'].includes(key)) {
      if (!Number.isFinite(value) || value < (key === 'temperature' ? -100 : 0) || value > (key === 'temperature' ? 250 : 100)) throw Object.assign(new Error(`Métrique ${key} invalide.`), { status: 400 });
    } else if (['smartHealthy', 'online'].includes(key)) {
      if (typeof value !== 'boolean') throw Object.assign(new Error(`Métrique ${key} doit être booléenne.`), { status: 400 });
    } else throw Object.assign(new Error(`Métrique inconnue : ${key}`), { status: 400 });
    metrics[key] = value;
  }
  if (!Object.keys(metrics).length) throw Object.assign(new Error('Aucune métrique.'), { status: 400 });
  const at = input.observedAt === undefined ? Date.now() : Date.parse(input.observedAt);
  if (!Number.isFinite(at) || at > Date.now() + 60000) throw Object.assign(new Error('observedAt invalide.'), { status: 400 });
  return commit(id, r => {
    if (r.metricsAt && at < Date.parse(r.metricsAt)) throw Object.assign(new Error('Échantillon plus ancien que le précédent.'), { status: 409 });
    // Each report is a complete sample: missing metrics become unknown, never falsely healthy.
    r.metrics = metrics; r.metricsAt = new Date(at).toISOString();
    if ('online' in metrics) { r.online = metrics.online; r.onlineAt = r.metricsAt; }
    // Missing measurements never resolve a known fault; a fresh healthy value is required.
    for (const key of Object.keys(defaults)) if (key in metrics) setAlert(r, key, metrics[key] >= (eq.monitor?.thresholds?.[key] ?? defaults[key]), key === 'temperature' || key === 'disk' ? 'critical' : 'warning', `${key} : ${metrics[key]}${key === 'temperature' ? ' °C' : ' %'}`, 'monitor');
    if ('smartHealthy' in metrics) setAlert(r, 'smart', !metrics.smartHealthy, 'critical', 'Défaut SMART signalé', 'monitor');
    if ('online' in metrics) setAlert(r, 'offline', !metrics.online, 'critical', 'Équipement hors ligne', 'monitor');
  }, 'Télémétrie reçue');
}
async function pingResult(id, online, diagnostic = '') {
  return commit(id, r => {
    r.pingAt = new Date().toISOString(); r.pingDiagnostic = diagnostic;
    r.pingFailures = online ? 0 : r.pingFailures + 1;
    if (online || r.pingFailures >= (equipment(id).monitor?.failureThreshold || 3)) {
      r.online = online; r.onlineAt = r.pingAt;
      setAlert(r, 'offline', !online, 'critical', 'Équipement injoignable', 'monitor');
    }
  }, online ? 'Sonde réseau OK' : 'Échec de sonde réseau');
}
async function indicator(id, force = false, blinkAllowed = true) {
  const eq = equipment(id), state = view(id);
  if (!force && !eq.monitor?.ledAlerts) return {};
  if (require('./routes/control').getJob()) return { ledError: 'Animation en cours : indicateur non appliqué.' };
  const { pairsFor } = require('./routes/rack');
  const { normalizeSides } = require('./utils');
  const { buildPatch } = require('./math');
  const { updateWLEDPatch, releaseWled } = require('./wled');
  if (blinkAllowed && eq.monitor?.ledAlerts && !state.maintenance.active && state.alerts.length && (eq.monitor?.alertMode || 'blink') === 'blink') {
    const units = eq.rack_units.map(u => u + (eq.rack_units.includes(0) ? 1 : 0));
    const color = state.alerts.some(a => a.severity === 'critical') ? '#ff3355' : '#ffcc33';
    const { animate } = require('./routes/control');
    try {
      const completed = await animate([
        () => updateWLEDPatch(buildPatch(pairsFor(units, normalizeSides(eq.side), color))),
        () => updateWLEDPatch(buildPatch(pairsFor(units, normalizeSides(eq.side), '#000000')))
      ], 3, 200);
      if (!completed) return { ledInterrupted: true };
      return indicator(id, force, false);
    } catch (error) { return { ledError: error.message }; }
  }
  const colorOf = r => r.maintenance.active ? '#ffb86b' : r.alerts.some(a => a.severity === 'critical') ? '#ff3355' : r.alerts.length ? '#ffcc33' : null;
  const pairs = pairsFor(eq.rack_units.map(u => u + (eq.rack_units.includes(0) ? 1 : 0)), normalizeSides(eq.side), '#000000');
  let active = false;
  for (const other of settings.config.equipments) {
    const r = view(other.id), color = colorOf(r);
    if (color && (r.maintenance.active || other.monitor?.ledAlerts)) {
      active = true;
      pairs.push(...pairsFor(other.rack_units.map(u => u + (other.rack_units.includes(0) ? 1 : 0)), normalizeSides(other.side), color));
    }
  }
  try { await updateWLEDPatch(buildPatch(pairs)); if (!active) await releaseWled(); return { ledApplied: true }; }
  catch (error) { return { ledError: error.message }; }
}
module.exports = { snapshot, view, maintenance, alert, telemetry, pingResult, indicator, equipment, STATE_PATH };

settings.events.on('change', () => {
  const ids = new Set(settings.config.equipments.map(eq => eq.id));
  const task = tail.then(() => {
    const next = new Map([...records].filter(([id]) => ids.has(id)));
    if (next.size === records.size) return;
    const history = events.filter(event => ids.has(event.equipmentId));
    const tmp = `${STATE_PATH}.${randomUUID()}.tmp`;
    try { fs.writeFileSync(tmp, JSON.stringify({records:[...next.values()],events:history}),{flag:'wx'});fs.renameSync(tmp,STATE_PATH); }
    catch (error) {try{fs.unlinkSync(tmp);}catch{} throw error;}
    records=next;events=history;
  });
  tail=task.catch(error=>console.error('Operations cleanup:',error.message));
});
