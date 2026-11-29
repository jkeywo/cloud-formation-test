const element = id => document.getElementById(id);
const colours = ['#80e4d1', '#f6b38f', '#c9aaff', '#9ac5ff', '#f2a2ca'];
const viewport = element('viewport');
const overlay = element('brush-overlay');
const pinLimit = 8;
let nextId = 1;

export function cleanBrush(raw) {
  const integer = (value, fallback, min, max) =>
    Number.isInteger(value) ? Math.max(min, Math.min(value, max)) : fallback;
  return {
    kind: integer(raw?.kind, 0, 0, 4),
    size: integer(raw?.size, 7, 2, 24),
    strength: integer(raw?.strength, 65, 5, 100),
    depth: integer(raw?.depth, 12, 3, 50),
  };
}

export function setUpBrush({ current, preference, save, view, volume, wrapped, ready, paused, invalidate }) {
  let action = 'paint';
  let selection;
  let active;
  let cursor;
  const slices = { satellite: 30, section: 50 };
  const kinds = volume ? ['Moisture', 'Dry air', 'High pressure', 'Inflow velocity', 'Low pressure']
    : ['Moisture', 'Dry air', 'Updraft'];
  const brushSettings = () => {
    const value = preference();
    return { ...value, kind: !volume && (value.kind > 2 || (view() === 'satellite' && value.kind === 2)) ? 0 : value.kind };
  };

  function displayPosition(b) {
    const satellite = view() === 'satellite';
    if (volume) {
      const slice = slices[view()] / 100;
      const distance = satellite ? Math.abs(1 - b.y - slice) : Math.abs(b.z - slice);
      if (distance > (view() === b.view ? b.depth : b.radius)) return null;
    }
    return [b.x, volume && satellite ? b.z : b.y];
  }

  function renderOverlay() {
    const entry = ready() ? current() : null;
    overlay.replaceChildren();
    if (!entry || view() === 'orbit' || wrapped()) return;
    function marker(b, classes, radius) {
      const point = displayPosition(b);
      if (!point) return;
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
      shape.setAttribute('cx', point[0] * 100);
      shape.setAttribute('cy', point[1] * 100);
      shape.setAttribute('rx', radius * 100);
      shape.setAttribute('ry', radius * 100);
      shape.style.setProperty('--brush', colours[b.kind]);
      shape.setAttribute('class', classes);
      overlay.append(shape);
    }
    if (paused()) for (const b of entry.strokes) marker(b, 'queued', b.radius);
    for (const pin of entry.pins) marker(pin, pin.id === selection ? 'selected' : '', .018);
    if (cursor) marker(cursor, '', cursor.radius);
  }

  function refresh() {
    const options = brushSettings();
    const entry = ready() ? current() : null;
    const pins = entry?.pins ?? [];
    const orbit = view() === 'orbit';
    const inspect = wrapped();
    if (!pins.some(pin => pin.id === selection)) selection = undefined;
    if (action === 'move' && !selection) action = 'paint';
    element('brush-tool').options[2].disabled = !volume && view() === 'satellite';
    element('brush-tool').options[2].textContent = kinds[2];
    for (const option of [...element('brush-tool').options].slice(3)) {
      option.hidden = !volume;
      option.disabled = !volume;
    }
    element('brush-tool').value = options.kind;
    for (const name of ['size', 'strength', 'depth']) {
      const slider = element('brush-' + name);
      slider.value = options[name];
      slider.setAttribute('aria-valuetext', `${options[name]}%`);
    }
    element('edit-slice').hidden = !orbit;
    element('edit-slice').textContent = inspect ? 'Inspect a slice' : 'Edit a slice';
    element('reset-camera').hidden = !orbit;
    element('brush-editor').hidden = orbit || inspect;
    element('slice-label').hidden = !volume || orbit;
    element('depth-label').hidden = !volume || orbit;
    element('brush-slice').value = slices[view()] ?? 50;
    element('brush-slice').setAttribute('aria-valuetext', `${slices[view()] ?? 50}%`);
    element('slice-title').textContent = view() === 'satellite'
      ? `Altitude ${slices.satellite}%` : `Slice ${slices.section}%`;
    element('pin-tool').disabled = orbit || !entry || pins.length === pinLimit;
    if (element('pin-tool').disabled && action === 'pin') action = 'paint';
    element('pin-tool').setAttribute('aria-pressed', action === 'pin');
    element('move-source').setAttribute('aria-pressed', action === 'move');
    element('move-source').disabled = orbit || !selection;
    element('delete-source').disabled = orbit || !selection;
    const list = element('source-list');
    list.replaceChildren(new Option(pins.length ? 'Select a source' : 'No sources', ''));
    for (const pin of pins) list.add(new Option(`${kinds[pin.kind]} ${pin.id}`, pin.id));
    list.value = selection ?? '';
    list.disabled = orbit;
    element('brush-help').textContent = inspect
      ? (orbit ? 'Drag to rotate the wrapped atmosphere.' : 'Change the slice to inspect the wrapped atmosphere.')
      : orbit ? 'Drag to rotate. Edit a slice to set edge conditions.'
      : action === 'move' ? 'Tap the new source position.'
      : action === 'pin' ? 'Tap the canvas to pin a source.'
        : volume ? 'Drag to apply the selected condition at the nearest edge.'
          : `Drag on the canvas to ${['add moisture', 'dry the air', 'create an updraft'][options.kind]}.`;
    renderOverlay();
  }

  function point(event) {
    const bounds = viewport.getBoundingClientRect();
    const unit = value => Math.max(0, Math.min(1, value));
    const x = unit((event.clientX - bounds.left) / bounds.width);
    const row = unit((event.clientY - bounds.top) / bounds.height);
    const satellite = view() === 'satellite';
    const [y, z] = !volume ? [row, .5]
      : satellite ? [1 - slices.satellite / 100, row] : [row, slices.section / 100];
    const { size, strength, depth, kind } = brushSettings();
    return onEdge({ x, y, z, view: view(), radius: size / 100, depth: depth / 100, strength: strength / 100, kind });
  }

  function onEdge(b) {
    if (!volume) return b;
    const dx = Math.min(b.x, 1 - b.x);
    const dz = Math.min(b.z, 1 - b.z);
    if (b.view === 'section' || dx <= dz) return { ...b, x: b.x < .5 ? 0 : 1 };
    return { ...b, z: b.z < .5 ? 0 : 1 };
  }

  function stamp(entry, brush) {
    if (entry.strokes.length < 512) entry.strokes.push(brush);
  }

  function paint(event) {
    if (!ready() || view() === 'orbit' || wrapped()) return;
    cursor = point(event);
    if (active?.id === event.pointerId && active.entry === current()) {
      const a = active.point;
      const b = cursor;
      const distance = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const spacing = Math.max(.012, b.radius * .32);
      const count = Math.floor(distance / spacing);
      for (let i = 1; i <= count; i++) {
        const t = i * spacing / distance;
        active.point = { ...b, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
          z: a.z + (b.z - a.z) * t };
        stamp(active.entry, onEdge(active.point));
      }
    }
    renderOverlay();
  }

  for (const target of viewport.querySelectorAll('canvas')) {
    target.addEventListener('pointerdown', event => {
      if (!ready() || view() === 'orbit' || wrapped() || event.button !== 0 || active) return;
      const entry = current();
      const b = point(event);
      if (action === 'pin') {
        selection = nextId++;
        entry.pins.push({ ...b, id: selection });
        action = 'paint';
      } else if (action === 'move') {
        const pin = entry.pins.find(pin => pin.id === selection);
        if (pin) Object.assign(pin, { x: b.x, y: b.y, z: b.z, view: b.view });
        action = 'paint';
      } else {
        target.setPointerCapture(event.pointerId);
        active = { id: event.pointerId, entry, point: b };
        stamp(entry, b);
      }
      cursor = b;
      refresh();
    });
    target.addEventListener('pointermove', paint);
    target.addEventListener('pointerleave', () => { cursor = undefined; renderOverlay(); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      target.addEventListener(type, event => {
        if (event.pointerId !== active?.id) return;
        if (type === 'pointerup') paint(event);
        active = undefined;
        if (event.pointerType === 'touch') cursor = undefined;
        renderOverlay();
      });
    }
  }
  for (const name of ['size', 'strength', 'depth']) element('brush-' + name).oninput = event => {
    preference()[name] = Number(event.target.value);
    save();
  };
  element('brush-tool').onchange = event => {
    preference().kind = Number(event.target.value);
    action = 'paint';
    save();
    refresh();
  };
  element('brush-slice').oninput = event => {
    slices[view()] = Number(event.target.value);
    cursor = undefined;
    refresh();
    invalidate();
  };
  element('pin-tool').onclick = () => { action = action === 'pin' ? 'paint' : 'pin'; refresh(); };
  element('move-source').onclick = () => { action = action === 'move' ? 'paint' : 'move'; refresh(); };
  element('source-list').onchange = event => { selection = Number(event.target.value); refresh(); };
  element('delete-source').onclick = () => {
    const entry = current();
    entry.pins = entry.pins.filter(pin => pin.id !== selection);
    refresh();
  };
  return {
    refresh() { active = undefined; cursor = undefined; action = 'paint'; refresh(); },
    renderOverlay,
    description() {
      if (view() === 'orbit') return wrapped() ? '3D · WRAPPED WORLD' : '3D ATMOSPHERE';
      const label = view() === 'satellite' ? 'SATELLITE' : 'CROSS-SECTION';
      return volume ? `${label} · ${slices[view()]}% ${view() === 'satellite' ? 'ALTITUDE' : 'DEPTH'}` : label;
    },
    slice(depth) { return Math.min(depth - 1, Math.floor(slices.section / 100 * depth)); },
  };
}

export function brushBatch(entry, start, includeStrokes) {
  const queued = includeStrokes ? entry.strokes.slice(start, start + 128 - entry.pins.length) : [];
  const pack = (b, scale) => [b.x, b.y, b.z, b.radius, b.depth, b.strength * scale, b.kind,
    Number(b.view === 'satellite')];
  return { used: queued.length, brush: Float32Array.from([
    ...entry.pins.flatMap(b => pack(b, b.kind >= 2 ? .035 : .014)),
    ...queued.flatMap(b => pack(b, b.kind >= 2 ? .32 : .18)),
  ]) };
}
