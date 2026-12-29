const axios = require('axios');
const settings = require('./config');
const { config } = settings;
function endpoints() {
  const base = new URL(process.env.WLED_API_URL || `http://${process.env.WLED_LAN_IP || config.common.wled?.ip}/json/state`);
  if (!['http:', 'https:'].includes(base.protocol)) throw new Error('Invalid WLED URL');
  const ws = new URL('/ws', base); ws.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  if (process.env.WLED_WS_PORT) ws.port = process.env.WLED_WS_PORT;
  if (process.env.WLED_WS_PATH) ws.pathname = process.env.WLED_WS_PATH;
  return { state: new URL('/json/state', base).href, info: new URL('/json/si', base).href, ws: ws.href };
}
const http = axios.create({ timeout: 4000, proxy: false });
let tail = Promise.resolve();
function exclusive(task) {
  const result = tail.then(task); tail = result.catch(() => {}); return result;
}
async function readWled() { return (await http.get(endpoints().info)).data; }
async function send(payload) {
  const { data } = await http.post(endpoints().state, payload);
  if (data?.error || data?.success === false) throw new Error(`WLED rejected command (${data.error || 'unknown'})`);
  return data;
}
// Individual LED indices are relative to each existing segment. Never recreate HA segments.
async function updateWLEDPatch(payload) {
  const revision = settings.revision;
  return exclusive(async () => {
    if (revision !== settings.revision) throw new Error('Configuration modifiée. Relancez la commande.');
    const { state } = await readWled();
    const pixels = payload.seg?.i;
    if (!pixels) return send(payload);
    const segments = (state.seg || []).filter(s => s.stop > s.start);
    const patches = new Map();
    for (let n = 0; n < pixels.length; n += 2) {
      const index = pixels[n];
      const matching = segments.filter(s => index >= s.start && index < s.stop);
      if (!matching.length) throw new Error(`LED ${index} is outside WLED segments`);
      for (const s of matching) {
        if ((s.grp || 1) !== 1 || s.spc || s.of || s.rev || s.mi || s.startY || s.stopY > 1) {
          throw new Error(`Segment ${s.id}: use a linear segment without grouping, spacing, offset, reverse or mirror for pixel control`);
        }
        if (!patches.has(s.id)) patches.set(s.id, { id: s.id, on: true, i: [] });
        patches.get(s.id).i.push(index - s.start, pixels[n + 1]);
      }
    }
    // WLED requires a separate wake-up before setting individual LEDs.
    if (!state.on) await send({ on: true });
    if ([...patches.values()].reduce((sum, p) => sum + p.i.length, 0) <= 256) return send({ transition: 0, seg: [...patches.values()] });
    // Keep each request below WLED's individual-color buffer limit.
    for (const patch of patches.values()) for (let offset = 0; offset < patch.i.length; offset += 256) {
      await send({ transition: 0, seg: [{ ...patch, i: patch.i.slice(offset, offset + 256) }] });
    }
    return { success: true };
  });
}
async function releaseWled() {
  return exclusive(async () => {
    const { state } = await readWled();
    await send({ seg: (state.seg || []).map(s => ({ id: s.id, frz: false })) });
  });
}
module.exports = { endpoints, readWled, send, exclusive, updateWLEDPatch, releaseWled };
