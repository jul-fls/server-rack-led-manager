'use strict';
const $ = id => document.getElementById(id);
let config, device, pixels, socket, selected = 20, reconnect, toastTimer, lastFrameAt = 0;
let selectedEquipment = new Set(), selectionMode = false, operations = { equipments: [], events: [] };
let tokenAsked = false;
let apiToken = ''; try { apiToken = sessionStorage.getItem('racklight-api-token') || ''; } catch {}
let preferences = {};
try { preferences = JSON.parse(localStorage.getItem('racklight') || '{}'); } catch {}
for (const id of ['color', 'times', 'interval']) if (preferences[id]) $(id).value = preferences[id];
function remember() {
  try { localStorage.setItem('racklight', JSON.stringify(Object.fromEntries(['color', 'times', 'interval'].map(id => [id, $(id).value])))); } catch {}
}
function notify(message, error = false) {
  $('toast').textContent = message; $('toast').className = error ? 'error' : ''; $('toast').style.display = 'block';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').style.display = 'none', 5000);
  $('log').textContent = `${new Date().toLocaleTimeString()} · ${message}\n` + $('log').textContent.slice(0, 10000);
}
async function request(path, body, method = 'POST') {
  const response = await fetch('/api' + path, { ...(body !== undefined ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(apiToken ? { Authorization: `Bearer ${apiToken}` } : {}) }, signal: AbortSignal.timeout(15000) });
  if (response.status === 401 && !apiToken && !tokenAsked) {
    tokenAsked = true;
    const token = window.prompt('Clé API Racklight (API_TOKEN) :');
    if (token) { apiToken = token; try { sessionStorage.setItem('racklight-api-token', token); } catch {} return request(path, body, method); }
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Erreur HTTP ${response.status}`);
  return result;
}
async function run(button, path, body = {}) {
  button.disabled = true;
  try { const result = await request(path, body); notify(result.message); await sync(); }
  catch (e) { notify(e.message, true); }
  finally { button.disabled = false; }
}
function online(ok, text) { $('dot').className = ok ? 'dot' : 'dot offline'; $('connection').textContent = text; }
function setDevice(data) {
  const ledCount = data.info?.leds?.count || device?.ledCount;
  device = { ...(data.state || data), ledCount };
  if ('job' in data) $('stop').textContent = data.job ? '■ Arrêter l’animation en cours' : '■ Arrêter les animations';
  if (typeof device.on !== 'boolean') return;
  online(true, data.info?.name || 'WLED connecté');
  $('power').textContent = device.on ? 'Éteindre' : 'Allumer'; $('power').setAttribute('aria-pressed', String(device.on));
  if (document.activeElement !== $('brightness')) $('brightness').value = device.bri;
  $('brightnessValue').value = `${Math.round(device.bri / 255 * 100)} %`;
  $('sync').textContent = `Synchronisé à ${new Date().toLocaleTimeString()}`;
  // Without a live pixel frame, do not pretend segment colors represent individual LEDs.
}
async function sync() {
  try {
    const data = await request('/wled');
    if (!rackDrag && !movingEquipment && config && data.configRevision !== config.configRevision) { config = await request('/status'); renderRack(); pixels = null; paint(); }
    setDevice(data);
  }
  catch (e) { online(false, 'WLED indisponible'); pixels = null; paint(); }
}
function normalizeUnits(eq) { const zero = eq.rack_units.includes(0); return eq.rack_units.map(u => u + (zero ? 1 : 0)); }
function select(u, shift) {
  const a = shift ? Math.min(selected, u) : u, b = shift ? Math.max(selected, u) : u;
  $('units').value = a === b ? String(a) : `${a}-${b}`;
  if (!shift) selected = u;
  highlight();
}
function highlight() {
  const match = $('units').value.match(/^(\d+)(?:-(\d+))?$/);
  document.querySelectorAll('.rack-row').forEach(row => {
    const u = Number(row.dataset.u), a = Number(match?.[1]), b = Number(match?.[2] || a);
    const active = !!match && u >= Math.min(a, b) && u <= Math.max(a, b);
    row.classList.toggle('selected', active); row.setAttribute('aria-pressed', String(active));
  });
}
function el(tag, className, text) { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element; }
function led(side, index) { const node = el('span', 'led'); node.dataset.side = side; node.dataset.index = index; return node; }
function renderRack() {
  closeEquipmentActions();
  const rack = $('rack'); rack.replaceChildren();
  function horizontal(side) { const bar = el('div', `horizontal-leds ${side}`); for (let i = 0; i < config.config[side]; i++) bar.append(led(side, i)); return bar; }
  rack.append(horizontal('top'));
  const body = el('div', 'rack-body');
  body.style.setProperty('--rack-units', config.rackUnitsCount);
  const equipmentUnits = config.equipments.map(eq => ({ eq, units: [...new Set(normalizeUnits(eq))].filter(u => u >= 1 && u <= config.rackUnitsCount).sort((a, b) => a - b) }));
  for (let u = config.rackUnitsCount; u >= 1; u--) {
    const row = el('div', 'rack-row'); row.dataset.u = u; row.tabIndex = 0; row.setAttribute('role', 'button');
    const names = equipmentUnits.filter(({ units }) => units.includes(u)).map(({ eq }) => eq.name || eq.id);
    row.setAttribute('aria-label', `Sélectionner U${u}${names.length ? ' · ' + names.join(', ') : ''}`);
    const local = side => Math.max(0, Math.min(config.config[side] - 1, Math.round(((u - 1) * config.rackUnitSize + (config.rackUnitSize - 1) / 2) / Math.max(1, config.verticalHeight - 1) * (config.config[side] - 1)) + config.calibrationOffset[side]));
    row.append(el('span', 'unit-label', `U${u}`), led('left', local('left')));
    const slot = el('div', 'rack-slot');
    slot.append(el('span', 'empty-slot'), el('span', 'empty-slot'));
    row.append(slot, led('right', local('right')), el('span', 'unit-label', String(u)));
    row.addEventListener('click', e => select(u, e.shiftKey));
    row.addEventListener('keydown', e => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); select(u, e.shiftKey); } });
    body.append(row);
  }
  // One block per contiguous occupied range. Gaps remain free units.
  const equipmentLayer = el('div', 'rack-equipment-layer');
  for (const { eq, units } of equipmentUnits) {
    const runs = [];
    for (const u of units) {
      const previous = runs[runs.length - 1];
      if (previous && u === previous.max + 1) previous.max = u;
      else runs.push({ min: u, max: u });
    }
    for (const { min, max } of runs) {
      const height = max - min + 1;
      const block = el('button', 'rack-equipment');
      block.type = 'button';
      block.setAttribute('aria-haspopup', 'dialog');
      block.setAttribute('aria-controls', 'equipmentActions');
      block.setAttribute('aria-expanded', 'false');
      block.dataset.search = `${eq.name || eq.id} ${eq.id}`.toLocaleLowerCase();
      block.addEventListener('click', event => { if (selectionMode || event.ctrlKey || event.metaKey) { toggleEquipmentSelection(eq.id); event.preventDefault(); return; } if (event.target.closest('.equipment-resize-handle') || Date.now() < suppressEquipmentClickUntil) { event.preventDefault(); return; } openEquipmentActions(eq, block); });
      const grip = el('span', 'equipment-drag-handle', '⠿');
      grip.title = 'Glisser pour déplacer'; grip.setAttribute('aria-hidden', 'true'); block.append(grip);
      block.addEventListener('pointerdown', event => startRackDrag(event, eq, block, body));
      block.addEventListener('keydown', event => {
        if (event.altKey && ['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); moveEquipment(eq, event.key === 'ArrowUp' ? 1 : -1, config.configRevision); }
      });
      for (const edge of ['top', 'bottom']) {
        const handle = el('span', `equipment-resize-handle resize-${edge}`);
        handle.dataset.edge = edge; handle.title = edge === 'top' ? 'Tirer pour ajuster le haut' : 'Tirer pour ajuster le bas'; handle.setAttribute('aria-hidden', 'true'); block.append(handle);
      }
      block.dataset.equipment = eq.id;
      block.append(el('span', 'equipment-status-dot'));
      block.classList.toggle('multi-selected', selectedEquipment.has(eq.id));
      block.dataset.minU = min; block.dataset.maxU = max;
      block.style.gridRow = `${config.rackUnitsCount - max + 1} / span ${height}`;
      block.style.gridColumn = eq.sides.length === 2 ? '1 / span 2' : eq.sides[0] === 'right' ? '2' : '1';
      const range = height === 1 ? `U${min}` : `U${min}–U${max}`;
      block.title = `${eq.name || eq.id} · ${height}U · ${range}`;
      block.append(el('span', 'rack-equipment-name', eq.name || eq.id));
      if (height > 1) block.append(el('span', 'rack-equipment-size', `${height}U · ${range}`));
      equipmentLayer.append(block);
    }
  }
  body.append(equipmentLayer);
  rack.append(body);
  rack.append(horizontal('bottom')); highlight(); filterRackEquipment();
  $('rackSize').textContent = `${config.rackUnitsCount}U`;
  $('pixelCount').textContent = `${Object.values(config.config).reduce((a,b) => a+b,0)} LEDs`;
  selectedEquipment = new Set([...selectedEquipment].filter(id => config.equipments.some(eq => eq.id === id)));
  updateSelection(); paintOperations();
  $('mapping').textContent = Object.keys(config.config).map(s => `${s}: ${config.config[s]} LEDs · départ ${config.sideStart[s]} · inversé ${config.reverse[s]} · décalage U ${config.calibrationOffset[s]}`).join('\n');
}
let activeEquipment = null;
let activeEquipmentBlock = null;
function closeEquipmentActions() {
  const popover = $('equipmentActions');
  if (popover.matches(':popover-open')) popover.hidePopover();
  if (activeEquipmentBlock) activeEquipmentBlock.setAttribute('aria-expanded', 'false');
  document.querySelectorAll('.rack-equipment.is-active').forEach(block => block.classList.remove('is-active'));
  activeEquipment = null; activeEquipmentBlock = null;
}
function positionEquipmentActions() {
  const popover = $('equipmentActions');
  if (!activeEquipmentBlock || !popover.matches(':popover-open')) return;
  const rect = activeEquipmentBlock.getBoundingClientRect();
  const width = popover.offsetWidth, height = popover.offsetHeight;
  const left = Math.max(16, Math.min(innerWidth - width - 16, rect.left + (rect.width - width) / 2));
  const below = rect.bottom + 8;
  const top = Math.max(16, Math.min(innerHeight - height - 16, below + height + 16 <= innerHeight ? below : rect.top - height - 8));
  popover.style.left = `${left}px`; popover.style.top = `${top}px`;
}
function openEquipmentActions(eq, block) {
  closeEquipmentActions();
  activeEquipment = eq; activeEquipmentBlock = block;
  const units = [...new Set(normalizeUnits(eq))].sort((a, b) => a - b);
  $('equipmentActionName').textContent = eq.name || eq.id;
  $('equipmentActionUnits').textContent = `U ${units.join(', ')} · ${eq.sides.map(s => s === 'left' ? 'gauche' : 'droite').join(' + ')}`;
  $('equipmentActionColor').value = $('color').value;
  $('equipmentActionHex').textContent = $('color').value.toUpperCase();
  $('equipmentActionHint').textContent = `Repérage : ${$('times').value} fois · ${$('interval').value} ms. Réglable dans « Personnaliser le repérage ».`;
  $('equipmentLight').setAttribute('aria-label', `Éclairer ${eq.name || eq.id}`);
  $('equipmentIdentify').setAttribute('aria-label', `Repérer ${eq.name || eq.id}`);
  document.querySelectorAll('.rack-equipment').forEach(candidate => candidate.classList.toggle('is-active', candidate.dataset.equipment === eq.id));
  block.setAttribute('aria-expanded', 'true');
  $('equipmentActions').showPopover();
  paintEquipmentDetails(eq);
  positionEquipmentActions();
}
function filterRackEquipment() {
  const query = $('search').value.trim().toLocaleLowerCase();
  const matches = new Set();
  document.querySelectorAll('.rack-equipment').forEach(block => {
    const match = block.dataset.search.includes(query);
    block.classList.toggle('filtered', !match); block.disabled = !match;
    if (match) matches.add(block.dataset.equipment);
  });
  $('equipmentCount').textContent = query ? `${matches.size} / ${config.equipments.length}` : `${config.equipments.length} équipement(s)`;
  $('equipmentEmpty').hidden = !query || matches.size > 0;
  if (activeEquipmentBlock?.disabled) closeEquipmentActions();
}
$('equipmentActions').addEventListener('toggle', event => { if (event.newState === 'closed') {
  // A queued close event may follow an immediate close/reopen on another block.
  if (!$('equipmentActions').matches(':popover-open')) closeEquipmentActions();
} });
window.addEventListener('resize', positionEquipmentActions, { passive: true });
window.addEventListener('scroll', positionEquipmentActions, { passive: true });
$('equipmentActionColor').oninput = () => { $('color').value = $('equipmentActionColor').value; updateColor(); };
$('equipmentLight').onclick = () => { if (activeEquipment) run($('equipmentLight'), `/equipment/${encodeURIComponent(activeEquipment.id)}`, options()); };
$('equipmentIdentify').onclick = () => { if (activeEquipment) run($('equipmentIdentify'), `/equipment/${encodeURIComponent(activeEquipment.id)}/blink`, options()); };
function options() { remember(); return { color: $('color').value, times: Number($('times').value), interval: Number($('interval').value) }; }
function target(button, blink) {
  const units = $('units').value.trim();
  if (!/^\d+(?:-\d+)?$/.test(units)) return notify('Saisissez une unité ou une plage : 12 ou 12-16.', true);
  const [a,b = a] = units.split('-').map(Number);
  if (Math.min(a,b) < 1 || Math.max(a,b) > config.rackUnitsCount) return notify(`Choisissez des unités entre 1 et ${config.rackUnitsCount}.`, true);
  run(button, `/rack-unit-u/${units.includes('-') ? 'range/' : ''}${units}${blink ? '/blink' : ''}`, options());
}
function paint() {
  $('previewDot').className = pixels ? 'dot' : 'dot offline';
  $('previewLabel').textContent = pixels ? 'APERÇU EN DIRECT' : 'APERÇU EN ATTENTE';
  document.querySelectorAll('.led').forEach(node => {
    let color = '#273135';
    if (pixels && config) {
      const side = node.dataset.side, len = config.config[side], local = Number(node.dataset.index);
      const index = config.sideStart[side] + (config.reverse[side] ? len - 1 - local : local);
      const frameCount = pixels.length / 3;
      const physicalCount = device?.ledCount || frameCount;
      const sampling = Math.max(1, Math.ceil(physicalCount / frameCount));
      const offset = Math.floor(index / sampling) * 3;
      if (offset >= 0 && offset + 2 < pixels.length) color = `rgb(${pixels[offset]},${pixels[offset+1]},${pixels[offset+2]})`;
    }
    node.style.backgroundColor = color; node.style.setProperty('--glow', pixels ? color : 'transparent');
  });
}
function connect() {
  if (socket && socket.readyState < 2) return;
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/wled-ws`, apiToken ? ['racklight', 'racklight-auth.' + btoa(unescape(encodeURIComponent(apiToken))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')] : []); socket.binaryType = 'arraybuffer';
  socket.onmessage = event => {
    if (typeof event.data === 'string') { try { const data = JSON.parse(event.data); if (data.state) setDevice(data); } catch {} return; }
    const frame = new Uint8Array(event.data);
    // WLED Peek binary frames start with a two-byte protocol header.
    if (frame[0] !== 76 || frame[1] !== 1 || (frame.length - 2) % 3) return;
    pixels = frame.subarray(2); lastFrameAt = Date.now(); paint();
  };
  socket.onclose = () => { pixels = null; paint(); clearTimeout(reconnect); reconnect = setTimeout(connect, 3000); };
  socket.onerror = () => socket.close();
}
$('apply').onclick = () => target($('apply'), false); $('blink').onclick = () => target($('blink'), true);
$('units').oninput = () => { const anchor = Number($('units').value.split('-')[0]); if (Number.isInteger(anchor)) selected = anchor; highlight(); }; $('search').oninput = filterRackEquipment;
$('power').onclick = () => run($('power'), '/wled/control', { on: !device?.on });
$('brightness').oninput = () => $('brightnessValue').value = `${Math.round($('brightness').value / 255 * 100)} %`;
$('brightness').onchange = () => run($('brightness'), '/wled/control', { brightness: Number($('brightness').value) });
$('release').onclick = () => run($('release'), '/wled/release'); $('stop').onclick = () => run($('stop'), '/animations/stop');
$('presetApply').onclick = () => run($('presetApply'), '/wled/control', { preset: Number($('preset').value) });
$('scan').onclick = () => run($('scan'), '/test/scan-u', options());
document.querySelectorAll('[data-global]').forEach(b => b.onclick = () => run(b, '/' + b.dataset.global));
document.querySelectorAll('[data-side]').forEach(b => { if (b.tagName === 'BUTTON') b.onclick = () => run(b, '/test/side/' + b.dataset.side); });
for (const color of ['#00ddaa', '#b9f880', '#7ac9ff', '#bd9fff', '#ffb86b', '#ff6b85', '#ffffff']) {
  const button = el('button', 'swatch'); button.style.background = color; button.setAttribute('aria-label', `Couleur ${color}`);
  button.onclick = () => { $('color').value = color; updateColor(); }; $('swatches').append(button);
}
function updateColor() { $('equipmentActionColor').value = $('color').value; $('equipmentActionHex').textContent = $('color').value.toUpperCase(); $('hex').textContent = $('color').value.toUpperCase(); document.querySelectorAll('.swatch').forEach(b => b.classList.toggle('active', b.getAttribute('aria-label') === `Couleur ${$('color').value}`)); remember(); }
$('color').oninput = updateColor; updateColor();
async function init() {
  $('refresh').disabled = true;
  try {
    config = await request('/status');
    if (Number($('units').value.split('-').pop()) > config.rackUnitsCount) { selected = config.rackUnitsCount; $('units').value = String(selected); }
    renderRack(); await sync(); await refreshOperations(); connect();
  }
  catch (e) { online(false, 'Serveur indisponible'); notify(e.message, true); }
  finally { $('refresh').disabled = false; }
}
$('refresh').onclick = init;
init(); setInterval(sync, 10000);

setInterval(() => { if (pixels && Date.now() - lastFrameAt > 5000) { pixels = null; paint(); } }, 1000);

let pendingConfig = null;
$('exportConfig').onclick = () => {
  const link = document.createElement('a'); link.href = '/api/config'; link.download = 'racklight-config.json'; document.body.append(link); link.click(); link.remove();
};
$('configFile').onchange = async () => {
  pendingConfig = null; $('importConfig').disabled = true;
  const file = $('configFile').files[0];
  if (!file) { $('configPreview').textContent = 'Aucun fichier sélectionné.'; return; }
  try {
    if (file.size > 128 * 1024) throw new Error('Le fichier dépasse la limite de 128 Ko.');
    const value = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    if (!value || typeof value !== 'object' || !value.common || !Array.isArray(value.equipments || [])) throw new Error('Fichier invalide : un objet common et une liste equipments sont attendus.');
    pendingConfig = value;
    $('configPreview').textContent = `${file.name} · ${value.common.rack_units_count ?? 42}U · ${(value.equipments || []).length} équipement(s). Cliquez sur Appliquer pour remplacer la configuration actuelle.`;
    $('importConfig').disabled = false;
  } catch (error) { $('configPreview').textContent = 'Fichier non chargé.'; notify(error.message, true); }
};
$('importConfig').onclick = async () => {
  if (!pendingConfig) return;
  $('importConfig').disabled = true;
  try {
    const result = await request('/config', pendingConfig);
    pendingConfig = null; $('configFile').value = ''; pixels = null;
    $('configPreview').textContent = 'Configuration enregistrée et appliquée.';
    await init(); notify(result.message);
  } catch (error) { notify(error.message, true); $('importConfig').disabled = false; }
};

let editingEquipmentId = null, editorRevision = null, confirmingDelete = false;
async function openEquipmentEditor(id = null) {
  closeEquipmentActions();
  try {
    await init();
    const full = await request('/config');
    const eq = id ? full.equipments.find(e => e.id === id) : null;
    if (id && !eq) throw new Error('Cet équipement n’existe plus.');
    editingEquipmentId = id; editorRevision = config.configRevision; confirmingDelete = false;
    $('equipmentForm').reset(); $('equipmentEditorError').textContent = '';
    $('equipmentEditorTitle').textContent = id ? 'Modifier l’équipement' : 'Ajouter un équipement';
    $('equipmentName').value = eq?.name || '';
    $('equipmentId').value = eq?.id || `equip-${Date.now().toString(36)}`;
    $('equipmentId').readOnly = !!id;
    $('equipmentType').value = eq?.type || '';
    for (const [id, key] of Object.entries({equipmentIp:'ip', equipmentAdminUrl:'admin_url', equipmentNetboxUrl:'netbox_url', equipmentModel:'model', equipmentSerial:'serial', equipmentNotes:'notes'})) $(id).value = eq?.[key] || '';
    $('monitorEnabled').checked = !!eq?.monitor?.enabled; $('monitorLeds').checked = !!eq?.monitor?.ledAlerts;
    $('monitorAlertMode').value = eq?.monitor?.alertMode || 'blink';
    $('monitorMethod').value = eq?.monitor?.method || 'ping'; $('monitorHost').value = eq?.monitor?.host || '';
    $('monitorPort').value = eq?.monitor?.port || 22; $('monitorFailures').value = eq?.monitor?.failureThreshold || 3; $('monitorStale').value = eq?.monitor?.staleSeconds || 300;
    for (const [id, key, fallback] of [['thresholdTemp','temperature',80],['thresholdDisk','disk',90],['thresholdRam','ram',90],['thresholdCpu','cpu',95]]) $(id).value = eq?.monitor?.thresholds?.[key] ?? fallback;
    $('equipmentUnits').value = eq ? normalizeUnits(eq).join(', ') : $('units').value;
    $('equipmentSide').value = eq?.side === 'left' || eq?.side === 'right' ? eq.side : Array.isArray(eq?.side) && eq.side.length === 1 ? eq.side[0] : 'both';
    $('deleteEquipment').hidden = !id; $('deleteEquipment').textContent = 'Supprimer';
    $('equipmentEditor').showModal(); $('equipmentName').focus();
  } catch (error) { notify(error.message, true); }
}
function editorEquipment() {
  const units = new Set();
  for (const token of $('equipmentUnits').value.split(',')) {
    const match = token.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) throw new Error('Utilisez des unités ou des plages : 5-10 ou 5, 7-9.');
    const a = Number(match[1]), b = Number(match[2] || match[1]);
    if (Math.min(a,b) < 1 || Math.max(a,b) > config.rackUnitsCount) throw new Error(`Unités attendues entre 1 et ${config.rackUnitsCount}.`);
    for (let u = Math.min(a,b); u <= Math.max(a,b); u++) units.add(u);
  }
  return { ...editorMetadata(), id: $('equipmentId').value.trim(), name: $('equipmentName').value.trim(), type: $('equipmentType').value.trim(), rack_units: [...units].sort((a,b) => a-b), side: $('equipmentSide').value };
}
$('addEquipment').onclick = () => openEquipmentEditor();
$('editEquipment').onclick = () => { if (activeEquipment) openEquipmentEditor(activeEquipment.id); };
$('closeEquipmentEditor').onclick = () => $('equipmentEditor').close();
$('equipmentForm').onsubmit = async event => {
  event.preventDefault(); $('equipmentEditorError').textContent = '';
  $('saveEquipment').disabled = true; $('deleteEquipment').disabled = true;
  try {
    const equipment = editorEquipment();
    const result = await request(editingEquipmentId ? `/equipment/${encodeURIComponent(editingEquipmentId)}` : '/equipment', { equipment, revision: editorRevision }, editingEquipmentId ? 'PUT' : 'POST');
    $('equipmentEditor').close(); await init(); notify(result.message);
  } catch (error) { $('equipmentEditorError').textContent = error.message; }
  finally { $('saveEquipment').disabled = false; $('deleteEquipment').disabled = false; }
};
$('deleteEquipment').onclick = async () => {
  if (!editingEquipmentId) return;
  if (!confirmingDelete) { confirmingDelete = true; $('deleteEquipment').textContent = 'Confirmer la suppression'; return; }
  $('deleteEquipment').disabled = true; $('saveEquipment').disabled = true;
  try {
    const result = await request(`/equipment/${encodeURIComponent(editingEquipmentId)}`, { revision: editorRevision }, 'DELETE');
    $('equipmentEditor').close(); await init(); notify(result.message);
  } catch (error) { $('equipmentEditorError').textContent = error.message; }
  finally { $('deleteEquipment').disabled = false; $('saveEquipment').disabled = false; }
};
$('equipmentForm').addEventListener('input', () => { confirmingDelete = false; $('deleteEquipment').textContent = 'Supprimer'; });

let rackDrag = null, movingEquipment = false, suppressEquipmentClickUntil = 0;
function equipmentSide(eq) { return eq.sides.length === 2 ? 'both' : eq.sides[0]; }
function moveError(eq, delta, side = equipmentSide(eq)) {
  const sides = side === 'both' ? ['left', 'right'] : [side];
  const units = normalizeUnits(eq).map(u => u + delta);
  if (units.some(u => u < 1 || u > config.rackUnitsCount)) return 'Hors des limites de la baie.';
  if (config.equipments.some(other => other.id !== eq.id && other.sides.some(side => sides.includes(side)) && normalizeUnits(other).some(u => units.includes(u)))) return 'Emplacement déjà occupé sur ce côté.';
  return '';
}
async function moveEquipment(eq, delta, revision, side = equipmentSide(eq)) {
  if ((!delta && side === equipmentSide(eq)) || movingEquipment) return;
  const error = moveError(eq, delta, side);
  if (error) return notify(error, true);
  movingEquipment = true; closeEquipmentActions();
  $('dragStatus').textContent = 'Enregistrement de la position…';
  try {
    await request(`/equipment/${encodeURIComponent(eq.id)}/move`, { delta, revision, side });
    await init(); notify(`${eq.name || eq.id} déplacé et enregistré.`);
  } catch (error) { notify(error.message, true); await init(); }
  finally { movingEquipment = false; $('dragStatus').textContent = ''; }
}
function startRackDrag(event, eq, block, body) {
  if (selectionMode || event.ctrlKey || event.metaKey || movingEquipment || rackDrag || event.button !== 0 || (event.pointerType === 'touch' && !event.target.closest('.equipment-drag-handle,.equipment-resize-handle'))) return;
  const d = rackDrag = { eq, block, body, pointer: event.pointerId, resizeEdge: event.target.closest('.equipment-resize-handle')?.dataset.edge, minU: Number(block.dataset.minU), maxU: Number(block.dataset.maxU), startX: event.clientX, x: event.clientX, startY: event.clientY, y: event.clientY, side: equipmentSide(eq), startBodyTop: body.getBoundingClientRect().top, rowHeight: body.querySelector('.rack-row').getBoundingClientRect().height, revision: config.configRevision, delta: 0, active: false, ghosts: [], frame: null };
  block.setPointerCapture(event.pointerId);
  function update(e) {
    if (e.pointerId !== d.pointer) return;
    d.y = e.clientY; d.x = e.clientX;
    if (!d.active && Math.hypot(d.y - d.startY, d.x - d.startX) >= 7) {
      d.active = true; closeEquipmentActions(); document.body.classList.add('rack-dragging');
      for (const original of body.querySelectorAll('.rack-equipment')) if (original.dataset.equipment === eq.id && (!d.resizeEdge || original === block)) {
        const ghost = original.cloneNode(true); ghost.classList.add('equipment-drop-preview'); ghost.tabIndex = -1; ghost.setAttribute('aria-hidden', 'true');
        original.classList.add('equipment-drag-source'); original.parentElement.append(ghost); d.ghosts.push(ghost);
      }
      tick();
    }
  }
  function targetSide(x) {
    // Keep the side for vertical gestures, especially when grabbing the edge handle.
    if (Math.abs(x - d.startX) < 12) return equipmentSide(eq);
    const rect = body.querySelector('.rack-equipment-layer').getBoundingClientRect();
    const relative = (x - rect.left) / rect.width;
    return relative < .35 ? 'left' : relative > .65 ? 'right' : 'both';
  }
  function tick() {
    if (rackDrag !== d || !d.active) return;
    if (d.y < 60) window.scrollBy(0, -12); else if (d.y > innerHeight - 60) window.scrollBy(0, 12);
    d.delta = Math.round((d.startY - d.y + body.getBoundingClientRect().top - d.startBodyTop) / d.rowHeight);
    d.side = d.resizeEdge ? equipmentSide(eq) : targetSide(d.x);
    d.error = d.resizeEdge ? resizeError(eq, d.minU, d.maxU, d.resizeEdge, d.delta) : moveError(eq, d.delta, d.side);
    for (const ghost of d.ghosts) {
      const min = Number(ghost.dataset.minU) + (d.resizeEdge === 'top' ? 0 : d.delta), max = Number(ghost.dataset.maxU) + (d.resizeEdge === 'bottom' ? 0 : d.delta);
      ghost.style.display = min < 1 || max > config.rackUnitsCount || min > max ? 'none' : '';
      ghost.style.gridColumn = d.side === 'both' ? '1 / span 2' : d.side === 'right' ? '2' : '1';
      ghost.style.gridRow = `${config.rackUnitsCount - max + 1} / span ${max - min + 1}`;
      ghost.classList.toggle('invalid', !!d.error);
    }
    const units = d.resizeEdge ? [d.minU + (d.resizeEdge === 'bottom' ? d.delta : 0), d.maxU + (d.resizeEdge === 'top' ? d.delta : 0)] : normalizeUnits(eq).map(u => u + d.delta);
    $('dragStatus').textContent = d.error || `${eq.name || eq.id} → U${Math.min(...units)}–U${Math.max(...units)} · ${d.side === 'both' ? 'Deux côtés' : d.side === 'left' ? 'Gauche' : 'Droite'} · Relâchez pour enregistrer`;
    d.frame = requestAnimationFrame(tick);
  }
  function finish(e) {
    if (e && e.pointerId !== undefined && e.pointerId !== d.pointer) return;
    const save = e?.type === 'pointerup' && d.active;
    if (save) { d.delta = Math.round((d.startY - e.clientY + body.getBoundingClientRect().top - d.startBodyTop) / d.rowHeight); d.side = d.resizeEdge ? equipmentSide(eq) : targetSide(e.clientX); d.error = d.resizeEdge ? resizeError(eq, d.minU, d.maxU, d.resizeEdge, d.delta) : moveError(eq, d.delta, d.side); }
    if (d.active) suppressEquipmentClickUntil = Date.now() + 400;
    cancelAnimationFrame(d.frame); rackDrag = null;
    block.removeEventListener('pointermove', update); block.removeEventListener('pointerup', finish); block.removeEventListener('pointercancel', finish);
    window.removeEventListener('keydown', escape); window.removeEventListener('blur', finish);
    if (block.hasPointerCapture(d.pointer)) block.releasePointerCapture(d.pointer);
    d.ghosts.forEach(ghost => ghost.remove()); body.querySelectorAll('.equipment-drag-source').forEach(node => node.classList.remove('equipment-drag-source'));
    document.body.classList.remove('rack-dragging'); $('dragStatus').textContent = '';
    if (save && d.error) notify(d.error, true); else if (save && d.resizeEdge) resizeEquipment(eq, d); else if (save) moveEquipment(eq, d.delta, d.revision, d.side);
  }
  function escape(e) { if (e.key === 'Escape') { e.preventDefault(); finish(); } }
  block.addEventListener('pointermove', update); block.addEventListener('pointerup', finish); block.addEventListener('pointercancel', finish);
  window.addEventListener('keydown', escape); window.addEventListener('blur', finish);
}

function resizeError(eq, minU, maxU, edge, delta) {
  const min = minU + (edge === 'bottom' ? delta : 0), max = maxU + (edge === 'top' ? delta : 0);
  if (min < 1 || max > config.rackUnitsCount || min > max) return 'Hauteur minimale : 1U. Restez dans les limites de la baie.';
  if (normalizeUnits(eq).some(u => (u < minU || u > maxU) && u >= min && u <= max)) return 'Chevauchement avec une autre partie de cet équipement.';
  if (config.equipments.some(other => other.id !== eq.id && other.sides.some(side => eq.sides.includes(side)) && normalizeUnits(other).some(u => u >= min && u <= max))) return 'Emplacement déjà occupé sur ce côté.';
  return '';
}
async function resizeEquipment(eq, d) {
  if (!d.delta || movingEquipment) return;
  movingEquipment = true; $('dragStatus').textContent = 'Enregistrement de la hauteur…';
  try {
    await request(`/equipment/${encodeURIComponent(eq.id)}/resize`, { edge: d.resizeEdge, delta: d.delta, minU: d.minU, maxU: d.maxU, revision: d.revision });
    await init(); notify(`${eq.name || eq.id} redimensionné et enregistré.`);
  } catch (error) { notify(error.message, true); await init(); }
  finally { movingEquipment = false; $('dragStatus').textContent = ''; }
}

function editorMetadata() {
  const result = {};
  for (const [id,key] of Object.entries({equipmentIp:'ip', equipmentAdminUrl:'admin_url', equipmentNetboxUrl:'netbox_url', equipmentModel:'model', equipmentSerial:'serial', equipmentNotes:'notes'})) result[key] = $(id).value.trim();
  result.monitor = { enabled:$('monitorEnabled').checked, ledAlerts:$('monitorLeds').checked, alertMode:$('monitorAlertMode').value, method:$('monitorMethod').value, host:$('monitorHost').value.trim(), port:Number($('monitorPort').value), failureThreshold:Number($('monitorFailures').value), staleSeconds:Number($('monitorStale').value), thresholds:{ temperature:Number($('thresholdTemp').value),disk:Number($('thresholdDisk').value),ram:Number($('thresholdRam').value),cpu:Number($('thresholdCpu').value) } };
  return result;
}
function toggleEquipmentSelection(id) { if (selectedEquipment.has(id)) selectedEquipment.delete(id); else { if(selectedEquipment.size >= 100)return notify('Sélection limitée à 100 équipements.',true); selectedEquipment.add(id); } updateSelection(); }
function updateSelection() {
  $('selectionCount').textContent = `${selectedEquipment.size} sélectionné(s)`;
  $('multiSelect').setAttribute('aria-pressed',String(selectionMode));
  $('selectionLight').disabled = $('selectionIdentify').disabled = !selectedEquipment.size;
  document.querySelectorAll('.rack-equipment:not(.equipment-drop-preview)').forEach(block => block.classList.toggle('multi-selected',selectedEquipment.has(block.dataset.equipment)));
}
$('multiSelect').onclick = () => { selectionMode = !selectionMode; closeEquipmentActions(); updateSelection(); };
$('selectionClear').onclick = () => { selectedEquipment.clear(); updateSelection(); };
async function selectionAction(action, button) { await run(button, '/equipment-actions', { ids:[...selectedEquipment],action,...options() }); updateSelection(); }
$('selectionLight').onclick = () => selectionAction('light',$('selectionLight'));
$('selectionIdentify').onclick = () => selectionAction('identify',$('selectionIdentify'));
const statusNames = { unknown:'État inconnu',online:'En ligne',offline:'Hors ligne',maintenance:'Maintenance',critical:'Critique',warning:'Avertissement' };
async function refreshOperations() {
  try { operations = await request('/operations'); paintOperations(); if(activeEquipment) { paintEquipmentDetails(activeEquipment); positionEquipmentActions(); } }
  catch (error) { $('alertCount').textContent = 'Indisponible'; }
}
function paintOperations() {
  const byId = new Map(operations.equipments.map(r => [r.id,r]));
  document.querySelectorAll('.rack-equipment').forEach(block => { const r = byId.get(block.dataset.equipment); block.dataset.status = r?.status || 'unknown'; const dot = block.querySelector('.equipment-status-dot'); if(dot) dot.title = statusNames[r?.status || 'unknown']; });
  $('alertList').replaceChildren();
  const alerts = operations.equipments.flatMap(r => r.alerts.map(a => ({...a,equipmentId:r.id,maintenance:r.maintenance.active})));
  $('alertCount').textContent = `${alerts.length} alerte(s)`;
  for (const alert of alerts) { const eq = config?.equipments.find(e=>e.id===alert.equipmentId); const line = el('div','alert-item'); line.append(el('strong','',eq?.name || alert.equipmentId),el('span','',`${alert.severity === 'critical' ? 'Critique' : 'Avertissement'} · ${alert.message}${alert.maintenance ? ' · Maintenance active' : ''}`)); $('alertList').append(line); }
  if(!alerts.length) $('alertList').append(el('p','footnote','Aucune alerte active. Les appareils sans données restent inconnus.'));
  $('operationEvents').replaceChildren();
  for(const event of operations.events.slice(0,20)) $('operationEvents').append(el('p','footnote',`${new Date(event.at).toLocaleString()} · ${event.equipmentId} · ${event.message}`));
}
function paintEquipmentDetails(eq) {
  const r = operations.equipments.find(r => r.id === eq.id);
  $('equipmentDetails').replaceChildren();
  for (const [label,key] of [['IP','ip'],['Modèle','model'],['Série','serial'],['Notes','notes']]) if(eq[key]) $('equipmentDetails').append(el('p','footnote',`${label} : ${eq[key]}`));
  for(const [label,key] of [['Administration ↗','admin_url'],['NetBox ↗','netbox_url']]) if(eq[key]) { try { const url = new URL(eq[key]); if(!['http:','https:'].includes(url.protocol))continue; const link = el('a','docs-link',label); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; $('equipmentDetails').append(link); } catch {} }
  $('equipmentOperation').textContent = statusNames[r?.status || 'unknown'] + (r?.pingDiagnostic ? ` · ${r.pingDiagnostic}` : '');
  $('equipmentMetrics').replaceChildren();
  for(const [label,key,unit] of [['Température','temperature','°C'],['Disque','disk','%'],['RAM','ram','%'],['CPU','cpu','%']]) $('equipmentMetrics').append(el('span','metric-value',`${label} : ${r?.metrics[key] ?? '—'} ${unit}`));
  $('equipmentMetrics').append(el('span','metric-value',`SMART : ${r?.metrics.smartHealthy === true ? 'OK' : r?.metrics.smartHealthy === false ? 'Défaut' : '—'}`));
  if(r?.metricsAt) $('equipmentMetrics').append(el('p','footnote',`Mesures : ${new Date(r.metricsAt).toLocaleString()}`));
  if(document.activeElement !== $('maintenanceNote')) $('maintenanceNote').value = r?.maintenance.note || '';
  $('maintenanceToggle').textContent = r?.maintenance.active ? 'Terminer la maintenance' : 'Activer la maintenance';
}
$('maintenanceToggle').onclick = async () => {
  if(!activeEquipment)return;
  const id = activeEquipment.id, current = operations.equipments.find(r=>r.id===id);
  $('maintenanceToggle').disabled = true;
  try { const result = await request(`/equipment/${encodeURIComponent(id)}/maintenance`, {active:!current?.maintenance.active,note:$('maintenanceNote').value},'PUT'); notify(result.message + (result.ledError ? ` LEDs : ${result.ledError}` : ''),!!result.ledError); await refreshOperations(); }
  catch(error) {notify(error.message,true);}
  finally {$('maintenanceToggle').disabled = false;}
};
setInterval(refreshOperations,5000);

$('apiKey').onclick = () => { const token = window.prompt('Clé API Racklight (vide pour effacer) :'); if(token !== null) { apiToken = token; tokenAsked = true; try { sessionStorage.setItem('racklight-api-token',token); } catch {} socket?.close(); init(); } };
