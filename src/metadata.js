const net = require('net');
const hostValid = value => typeof value === 'string' && value.length <= 253 && (net.isIP(value) !== 0 || /^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(value));
function validateMetadata(eq) {
  for (const [field, max] of Object.entries({ ip: 253, admin_url: 2048, netbox_url: 2048, model: 256, serial: 128, notes: 4000, type: 128 })) {
    if (eq[field] !== undefined && (typeof eq[field] !== 'string' || eq[field].length > max)) throw new Error(`${eq.id}.${field} invalide.`);
  }
  if (eq.ip && !hostValid(eq.ip)) throw new Error(`${eq.id}.ip : IP ou nom d’hôte attendu.`);
  for (const field of ['admin_url', 'netbox_url']) if (eq[field]) {
    let url; try { url = new URL(eq[field]); } catch { throw new Error(`${field} invalide.`); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(`${field} : URL HTTP(S) sans identifiants attendue.`);
  }
  if (eq.monitor === undefined) return;
  const m = eq.monitor;
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('monitor doit être un objet.');
  for (const key of ['enabled', 'ledAlerts']) if (m[key] !== undefined && typeof m[key] !== 'boolean') throw new Error(`monitor.${key} doit être booléen.`);
  if (m.host !== undefined && m.host !== '' && !hostValid(m.host)) throw new Error('Hôte de monitoring invalide.');
  if (m.enabled && !hostValid(m.host || eq.ip)) throw new Error('Renseignez une IP ou un hôte avant d’activer les sondes.');
  if (m.alertMode !== undefined && !['solid', 'blink'].includes(m.alertMode)) throw new Error('Mode alerte : solid ou blink.');
  if (m.method !== undefined && !['ping', 'tcp'].includes(m.method)) throw new Error('Méthode : ping ou tcp.');
  for (const [key, min, max] of [['port', 1, 65535], ['failureThreshold', 1, 10], ['staleSeconds', 30, 86400]]) if (m[key] !== undefined && (!Number.isInteger(m[key]) || m[key] < min || m[key] > max)) throw new Error(`monitor.${key} invalide.`);
  if (m.thresholds !== undefined) {
    if (!m.thresholds || typeof m.thresholds !== 'object' || Array.isArray(m.thresholds)) throw new Error('Seuils invalides.');
    for (const [key, value] of Object.entries(m.thresholds)) if (!['cpu', 'ram', 'disk', 'temperature'].includes(key) || !Number.isFinite(value) || value < 0 || value > (key === 'temperature' ? 250 : 100)) throw new Error(`Seuil ${key} invalide.`);
  }
}
module.exports = { validateMetadata, hostValid };
