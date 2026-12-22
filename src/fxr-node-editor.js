// fxr-node-editor.js
// Per-node editor (every field editable with sliders, colour pickers, selects, keyframes),
// grouped into Appearance / Behaviour / All fields, and node isolation (Disable / Solo) for @cccode/fxr.
// Only depends on @cccode/fxr. No framework.
//
//   const ed = mountNodeEditor(element, {
//     fxr,                          // an FXR instance
//     onBeforeEdit() {},            // called before any change, e.g. take an undo snapshot
//     onChange({ live }) {},        // called after a change; live=true while a slider is dragged
//     onVisibilityChange(vis) {},   // Disable/Solo changed: vis = { off: [...], solo: [...] }
//   })
//   ed.setFXR(fxr); ed.render(); ed.visibility; ed.setVisibility({ off, solo }); ed.fieldMode = 'behaviour'
//   opts.fieldMode: 'appearance' (default) | 'behaviour' | 'all'
//
//   previewCopy(fxr, game, vis) -> a copy with hidden nodes made invisible, for the reloader.
//   The original FXR is never changed by Disable / Solo.
import * as L from '@cccode/fxr'
const { FXR, ActionType, NodeType } = L

// ------------------------------------------------------------------ helpers
const VISUAL = new Set(['PointSprite', 'Line', 'QuadLine', 'BillboardEx', 'MultiTextureBillboardEx', 'Model', 'LegacyTracer',
  'Distortion', 'RadialBlur', 'PointLight', 'GPUStandardParticle', 'GPUStandardCorrectParticle', 'LightShaft', 'GPUSparkParticle',
  'GPUSparkCorrectParticle', 'Tracer', 'LensFlare', 'RichModel', 'SpotLight'])
const POST = new Set(['Distortion', 'RadialBlur']) // no colour; node colour leaves them alone
const MAIN_KEYS = ['blendMode', 'texture', 'layer1', 'layer2', 'layer3', 'mask', 'normalMap', 'model',
  'color1', 'color2', 'color3', 'color4', 'color', 'layer1Color', 'layer2Color', 'layer3Color',
  'rgbMultiplier', 'alphaMultiplier', 'rgbMultiplier2', 'alphaMultiplier2', 'intensity',
  'bloom', 'bloomColor', 'bloomStrength', 'width', 'height', 'alphaFadeThreshold', 'alphaThreshold',
  'diffuseColor', 'diffuseMultiplier', 'specularColor', 'specularMultiplier', 'radius', 'falloffExponent']
const BLEND = { 0: '0 Unk0 (Add-like)', 1: '1 Source', 2: '2 Normal', 3: '3 Multiply', 4: '4 Add', 5: '5 Subtract', 6: '6 Unk6 (Normal-like)', 7: '7 Unk7 (Add-like)' }

const num = v => (v && typeof v === 'object' && 'value' in v && !Array.isArray(v.value)) ? v.value : v
const isProp = v => v && typeof v === 'object' && !Array.isArray(v) && typeof v.scale === 'function'
const isColor = v => (Array.isArray(v) && v.length === 4) || (isProp(v) && v.componentCount === 4)
const isScalar = v => typeof v === 'number' || (isProp(v) && v.componentCount === 1)
const animated = v => isProp(v) && !('value' in v && v.modifiers?.length === 0)
const peakOf = v => { if (typeof v === 'number') return v; try { const m = v.max(); return typeof m === 'number' ? m : Math.max(...m) } catch { return 0 } }
const colorAt0 = v => { if (Array.isArray(v)) return v; try { return v.valueAt(0) } catch { return [1, 1, 1, 1] } }
const colorPeak = (v, chan) => {
  if (Array.isArray(v)) return chan === 'a' ? v[3] : Math.max(v[0], v[1], v[2])
  try { const m = v.max(); return chan === 'a' ? m[3] : Math.max(m[0], m[1], m[2]) } catch { return 1 }
}
const niceMax = v => { const m = Math.max(1, Math.abs(v) * 3); const p = Math.pow(10, Math.floor(Math.log10(m))); return Math.ceil(m / p) * p }
const keysOf = a => { let j; try { j = a.toJSON() } catch { return [] } return Object.keys(j.properties ?? j).filter(k => k !== 'type' && k in a) }
const texOf = a => num(a.texture ?? a.layer1 ?? 0)
const isVec = v => (Array.isArray(v) && (v.length === 2 || v.length === 3) && v.every(x => typeof x === 'number')) || (isProp(v) && (v.componentCount === 2 || v.componentCount === 3))

// Config slots of a node, in display order: [slot, label, group ('a' appearance / 'b' behaviour), action types it can hold]
const SLOTS = [
  ['nodeAttributes', 'Node lifetime & attachment', 'b', ['NodeAttributes']],
  ['nodeTransform', 'Node position & rotation', 'b', ['None', 'StaticNodeTransform', 'RandomNodeTransform']],
  ['nodeMovement', 'Node movement', 'b', ['None', 'NodeAcceleration', 'NodeTranslation', 'NodeSpin', 'NodeAttachToCamera', 'NodeAccelerationRandomTurns', 'NodeAccelerationPartialFollow', 'NodeAccelerationSpin', 'NodeSpeed', 'NodeSpeedRandomTurns', 'NodeSpeedPartialFollow', 'NodeSpeedSpin']],
  ['emitter', 'Emitter (when and how many spawn)', 'b', ['OneTimeEmitter', 'PeriodicEmitter', 'EqualDistanceEmitter']],
  ['emitterShape', 'Emitter shape (where they spawn)', 'b', ['PointEmitterShape', 'DiskEmitterShape', 'RectangleEmitterShape', 'SphereEmitterShape', 'BoxEmitterShape', 'CylinderEmitterShape']],
  ['directionSpread', 'Direction spread', 'b', ['NoSpread', 'CircularSpread', 'EllipticalSpread', 'RectangularSpread']],
  ['nodeSelector', 'Node selector (which child each spawn uses)', 'b', ['SelectAllNodes', 'SelectRandomNode']],
  ['particleAttributes', 'Particle lifetime & attachment', 'b', ['ParticleAttributes']],
  ['particleModifier', 'Particle speed, scale & colour', 'b', ['ParticleModifier']],
  ['particleMovement', 'Particle movement', 'b', ['None', 'ParticleAcceleration', 'ParticleSpeed', 'ParticleAccelerationRandomTurns', 'ParticleSpeedRandomTurns', 'ParticleAccelerationPartialFollow', 'ParticleSpeedPartialFollow']],
  ['nodeForceMovement', 'Node force movement', 'b', ['None', 'NodeForceSpeed', 'NodeForceAcceleration']],
  ['particleForceMovement', 'Particle force movement', 'b', ['None', 'ParticleForceSpeed', 'ParticleForceAcceleration', 'ParticleForceCollision']],
  ['nodeAudio', 'Node sound', 'b', ['None', 'NodeSound']],
  ['emissionAudio', 'Emission sound', 'b', ['None', 'EmissionSound']],
  ['appearance', 'Appearance', 'a', ['None', 'BillboardEx', 'MultiTextureBillboardEx', 'PointSprite', 'Line', 'QuadLine', 'Model', 'RichModel', 'Tracer', 'LegacyTracer', 'Distortion', 'RadialBlur', 'PointLight', 'SpotLight', 'LensFlare', 'LightShaft', 'GPUStandardParticle', 'GPUStandardCorrectParticle', 'GPUSparkParticle', 'GPUSparkCorrectParticle']],
]
const ENUMS = { attachment: 'AttachMode', orientation: 'OrientationMode', direction: 'InitialDirection' } // shown as dropdowns
const FIELD_MODES = [['appearance', 'Appearance', 'Texture, blend, colours, size: how it looks'],
  ['behaviour', 'Behaviour', 'Lifetime, emitter, spawn area, position, movement, speed, scale: how it behaves'],
  ['all', 'All fields', 'Every field of every action, unknown ones included']]
const newAction = t => t === 'None' ? new L.Action() : new L[t]()
const clamp01 = x => Math.min(1, Math.max(0, x))
const toHex = c => '#' + c.slice(0, 3).map(x => Math.round(clamp01(x) * 255).toString(16).padStart(2, '0')).join('')
const fromHex = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255)
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue
    if (k === 'class') el.className = v
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c))
  return el
}

// ------------------------------------------------------------------ node isolation (no UI)
// Nodes are numbered depth-first from the root (root = 1).
// off: disabled node numbers (their children go too). solo: if any, only these and their children are visible.
export function nodeVisibility(root, { off = [], solo = [] } = {}) {
  const offS = new Set(off), soloS = new Set(solo), out = new Map(); let n = 0
  const walk = (node, offAbove, soloAbove) => {
    const no = ++n, isOff = offAbove || offS.has(no), inSolo = soloAbove || soloS.has(no)
    out.set(node, { no, visible: !isOff && (soloS.size === 0 || inSolo), off: offS.has(no), solo: soloS.has(no), offAbove })
    node.nodes?.forEach(c => walk(c, isOff, inSolo))
  }
  walk(root, false, false)
  return out
}
// Copy for the live preview: hidden nodes keep their place in the tree (state configs,
// timing and emitters stay the same) but their visual actions get 0 alpha/diffuse/specular multipliers.
export function previewCopy(fxr, game, vis) {
  if (!vis?.off?.length && !vis?.solo?.length) return fxr
  const copy = FXR.read(fxr.toArrayBuffer(game), game)
  for (const [node, st] of nodeVisibility(copy.root, vis)) {
    if (st.visible) continue
    for (const a of node.walkActions(false)) {
      if (!VISUAL.has(ActionType[a.type])) continue
      for (const k of ['alphaMultiplier', 'diffuseMultiplier', 'specularMultiplier']) if (k in a) a[k] = 0
    }
  }
  return copy
}

// ------------------------------------------------------------------ editor UI
export function mountNodeEditor(container, opts = {}) {
  let fxr = opts.fxr, vis = { off: [], solo: [] }, mode = opts.fieldMode ?? 'appearance'
  const before = () => opts.onBeforeEdit?.()
  const changed = live => opts.onChange?.({ live: !!live })
  const visChanged = () => { opts.onVisibilityChange?.({ off: [...vis.off], solo: [...vis.solo] }); render() }
  const toggle = (no, kind) => { const a = vis[kind], i = a.indexOf(no); i >= 0 ? a.splice(i, 1) : a.push(no); visChanged() }
  const clearVis = () => { vis = { off: [], solo: [] }; visChanged() }

  const treeEl = h('div', { class: 'fne-list' }), cardsEl = h('div', { class: 'fne-cards' })
  container.classList.add('fne')
  container.replaceChildren(h('div', { class: 'fne-tree' }, h('div', { class: 'fne-head' }, 'Nodes',
    h('button', { class: 'fne-btn', title: 'Enable all nodes and stop solo', onclick: clearVis }, 'Show all')), treeEl), cardsEl)

  function deleteNode(parent, index) {
    before(); parent.nodes.splice(index, 1)
    vis = { off: [], solo: [] } // numbers shift after a delete
    changed(); visChanged()
  }
  function tintNode(node, hex) { // hue only: keeps each colour's brightness and alpha
    const p = fromHex(hex), pv = Math.max(...p)
    node.recolor((c, cfg, a) => {
      if (a && POST.has(ActionType[a.type])) return c
      const v = Math.max(c[0], c[1], c[2])
      return pv < 1e-6 ? [0, 0, 0, c[3]] : [p[0] / pv * v, p[1] / pv * v, p[2] / pv * v, c[3]]
    }, false)
  }
  function baseColor(acts) {
    for (const a of acts) for (const k of ['color1', 'diffuseColor', 'color', 'color2']) {
      if (!(k in a)) continue
      const c = colorAt0(a[k]), v = Math.max(c[0], c[1], c[2])
      if (v > 0) return toHex(c.slice(0, 3).map(x => x / v))
    }
    return '#ffffff'
  }
  const btn = (txt, title, on, fn, cls = '') => h('button', { class: `fne-btn ${cls}${on ? ' on' : ''}`, title, onclick: e => { e.stopPropagation(); fn() } }, txt)

  function render() {
    treeEl.replaceChildren(); cardsEl.replaceChildren()
    if (!fxr) return
    const v0 = nodeVisibility(fxr.root, vis)
    cardsEl.append(h('div', { class: 'fne-top' },
      h('span', { class: 'fne-hint' }, 'Fields'),
      h('span', { class: 'fne-seg' }, FIELD_MODES.map(([k, t, tip]) => btn(t, tip, mode === k, () => { mode = k; render() }))),
      vis.off.length || vis.solo.length ? h('span', { class: 'fne-vis' }, `Preview: ${vis.solo.length ? 'solo ' + vis.solo.join(', ') : ''}${vis.solo.length && vis.off.length ? ' · ' : ''}${vis.off.length ? 'disabled ' + vis.off.join(', ') : ''}`) : null,
      h('span', { class: 'fne-hint' }, 'Disable and Solo only change the preview. They are never saved into the file.')))
    const solo = [], rest = []; let n = 0
    const walk = (node, depth, path, parent, index) => {
      const no = ++n, st = v0.get(node), kids = node.nodes?.length ?? 0
      const acts = [...node.walkActions(false)].filter(a => VISUAL.has(ActionType[a.type]))
      const type = NodeType[node.type] ?? node.constructor.name
      const del = parent ? () => deleteNode(parent, index) : null
      const label = acts.length ? acts.map(a => ActionType[a.type] + (texOf(a) ? ' ' + texOf(a) : '')).join(', ') : type
      const row = h('div', { class: 'fne-row' + (st.visible ? '' : ' hidden'), onclick: () => cardsEl.querySelector(`[data-node="${no}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
        h('span', { class: 'fne-label', style: `padding-left:${depth * 12}px` }, `${no}. ${label}`),
        btn(st.off || st.offAbove ? '◌' : '●', st.offAbove ? 'Hidden because a parent is disabled' : 'Disable / enable this node and its children', !st.off, () => toggle(no, 'off')),
        btn('S', 'Solo: show only soloed nodes and their children', st.solo, () => toggle(no, 'solo')),
        del ? btn('✕', `Delete node ${no}${kids ? ` and its ${kids} child node(s)` : ''}`, false, del, 'del') : h('span', { class: 'fne-btn ghost' }, '✕'))
      treeEl.append(row)
      {
        const tint = h('input', { type: 'color', value: baseColor(acts) })
        tint.addEventListener('pointerdown', before)
        tint.addEventListener('input', () => { tintNode(node, tint.value); changed(true) })
        tint.addEventListener('change', () => { changed(); render() })
        const card = h('div', { class: 'fne-card' + (st.visible ? '' : ' hidden'), 'data-node': no },
          h('h3', {}, `Node ${no}`, h('span', { class: 'fne-tools' },
            btn(st.off ? 'Disabled' : 'Enabled', 'Turn this node on/off in the preview', !st.off, () => toggle(no, 'off')),
            btn('Solo', 'Show only this node (and its children) in the preview', st.solo, () => toggle(no, 'solo')),
            acts.length ? h('label', { class: 'fne-tint', title: 'Changes the hue of every colour in this node, keeping brightness and alpha' }, 'Node colour ', tint) : null,
            del ? btn('Delete', 'Delete this node and its children', false, del, 'del') : null),
            h('span', { class: 'fne-sub' }, `${type} · ${path}${st.visible ? '' : ' · hidden in preview'}`)),
          nodeBody(node))
        ;(vis.solo.length && st.visible ? solo : rest).push(card)
      }
      node.nodes?.forEach((c, i) => walk(c, depth + 1, `${path}/nodes/${i}`, node, i))
    }
    walk(fxr.root, 0, 'root', null, 0)
    if (solo.length) cardsEl.append(h('div', { class: 'fne-sec' }, `Soloed (${solo.length})`), ...solo, ...(rest.length ? [h('div', { class: 'fne-sec' }, 'Other nodes (hidden in preview)')] : []))
    cardsEl.append(...rest)
  }

  // A card body: one panel per config slot, filtered by the field mode
  function nodeBody(node) {
    const out = []
    if (!node.configs) { // root node: loose actions only
      if (mode === 'all') for (const a of node.walkActions(false)) out.push(h('div', { class: 'fne-act' }, h('div', { class: 'fne-acthead' }, ActionType[a.type] ?? String(a.type)), fieldGrid(a, 'all')))
      if (!out.length) out.push(h('div', { class: 'fne-hint' }, 'Root node.'))
      return out
    }
    node.configs.forEach((c, ci) => {
      if (node.configs.length > 1) out.push(h('div', { class: 'fne-sec small' }, `State config ${ci}`))
      for (const [slot, label, grp, types] of SLOTS) {
        if (!(slot in c)) continue
        if ((mode === 'appearance' && grp !== 'a') || (mode === 'behaviour' && grp === 'a')) continue
        out.push(slotPanel(c, slot, label, types))
      }
      if (mode !== 'behaviour' && !('appearance' in c)) {
        // e.g. NodeEmitter: it cannot draw, it spawns its children. Offer a child that can.
        out.push(h('div', { class: 'fne-act' }, h('div', { class: 'fne-acthead' }, 'Appearance'),
          h('div', { class: 'fne-hint' }, `A ${NodeType[node.type]} node has no appearance of its own: it spawns its child nodes.`),
          btn('+ Add billboard child node', 'Adds a Basic node with a BillboardEx (Add blend, faces the camera)', false, () => {
            before()
            const child = new L.BasicNode(), bb = new L.BillboardEx(); bb.blendMode = 4; bb.orientation = 1
            child.configs[0].appearance = bb; node.nodes.push(child)
            changed(); render()
          })))
      }
    })
    return out
  }
  // Slot header with a type picker: None -> BillboardEx adds an appearance, Point -> Sphere changes the spawn area, etc.
  function slotPanel(c, slot, label, types) {
    const a = c[slot], t = ActionType[a.type] ?? String(a.type)
    const sel = h('select', { class: 'fne-slotsel', disabled: types.length < 2 }, [...new Set([t, ...types])].map(x => h('option', { value: x }, x)))
    sel.value = t
    sel.onchange = () => { before(); c[slot] = newAction(sel.value); if (sel.value === 'BillboardEx') { c[slot].blendMode = 4; c[slot].orientation = 1 } changed(); render() }
    const head = h('div', { class: 'fne-acthead' }, label, sel,
      texOf(a) ? h('span', { class: 'fne-hint' }, `s${String(texOf(a)).padStart(5, '0')}`) : null,
      'blendMode' in a ? h('span', { class: 'fne-hint' }, `blend ${BLEND[num(a.blendMode)] ?? num(a.blendMode)}`) : null)
    const wrap = h('div', { class: 'fne-act' + (t === 'None' ? ' empty' : '') }, head)
    if (t === 'None') return wrap
    if (POST.has(t)) wrap.append(h('div', { class: 'fne-hint' }, 'Distortion / radial blur: no colour.'))
    wrap.append(fieldGrid(a, mode === 'appearance' ? 'main' : 'all'))
    return wrap
  }
  function fieldGrid(a, which) {
    const grid = h('div', { class: 'fne-props' }), keys = keysOf(a)
    for (const k of which === 'all' ? keys : MAIN_KEYS.filter(k => keys.includes(k))) {
      const v = a[k]
      if (k === 'blendMode') grid.append(blendRow(a))
      else if (ENUMS[k] && L[ENUMS[k]] && typeof v === 'number') grid.append(enumRow(a, k, L[ENUMS[k]]))
      else if (/^(texture|layer[123]|mask|normalMap|model)$/.test(k) && isScalar(v) && !animated(v)) grid.append(intRow(a, k))
      else if (typeof v === 'boolean') grid.append(boolRow(a, k))
      else if (isColor(v)) grid.append(colorRow(a, k))
      else if (isScalar(v)) grid.append(scalarRow(a, k))
      else if (isVec(v)) grid.append(vecRow(a, k))
    }
    if (!grid.children.length) grid.append(h('div', { class: 'fne-hint' }, 'No editable fields.'))
    return grid
  }
  function enumRow(a, k, E) {
    const s = h('select', {}, Object.entries(E).filter(([, v]) => typeof v === 'number').map(([n, v]) => h('option', { value: v }, `${v} ${n}`)))
    s.value = String(a[k]); if (s.value !== String(a[k])) { s.append(h('option', { value: a[k] }, String(a[k]))); s.value = String(a[k]) }
    s.onchange = () => { before(); a[k] = Number(s.value); changed() }
    const r = prow(k); r.append(s); return r
  }
  function vecRow(a, k) {
    const v = a[k], r = prow(k + (animated(v) ? ' (animated)' : ''))
    const arr = Array.isArray(v) ? v : (isProp(v) && !animated(v) && Array.isArray(v.value) ? v.value : null)
    if (arr) {
      const boxes = arr.map((x, i) => h('input', { type: 'number', step: 'any', class: 'fne-num', value: +x.toFixed(4), title: 'xyz'[i] }))
      boxes.forEach(b => { b.onchange = () => { before(); a[k] = boxes.map(e => Number(e.value)); changed() } })
      r.append(h('span', { class: 'fne-vec' }, boxes))
    } else r.append(keyEditor(a, k))
    return r
  }
  // Keyframes of an animated value: each time and value editable, keys can be added and removed
  function keyEditor(a, k) {
    const v = a[k]
    if (!v?.keyframes) return h('span', { class: 'fne-hint' }, 'Random or special curve: edit it as JSON.')
    const box = h('div', { class: 'fne-keys' })
    const draw = () => {
      box.replaceChildren()
      v.keyframes.forEach((kf, i) => {
        const t = h('input', { type: 'number', step: 'any', class: 'fne-num', value: +kf.position.toFixed(4), title: 'Time (s)' })
        t.onchange = () => { before(); kf.position = Number(t.value); changed() }
        const vals = Array.isArray(kf.value) ? kf.value : [kf.value]
        const vb = vals.map((x, j) => { const e = h('input', { type: 'number', step: 'any', class: 'fne-num', value: +x.toFixed(4) }); e.onchange = () => { before(); if (Array.isArray(kf.value)) kf.value[j] = Number(e.value); else kf.value = Number(e.value); changed() }; return e })
        box.append(h('div', { class: 'fne-krow' }, 't', t, '→', vb, btn('✕', 'Remove this key', false, () => { if (v.keyframes.length < 2) return; before(); v.keyframes.splice(i, 1); changed(); draw() }, 'del')))
      })
      box.append(btn('+ key', 'Add a key after the last one', false, () => {
        before(); const last = v.keyframes[v.keyframes.length - 1]
        v.keyframes.push(new L.Keyframe(last.position + 0.1, Array.isArray(last.value) ? [...last.value] : last.value)); changed(); draw()
      }))
    }
    draw(); return box
  }
  const prow = (label, title) => h('div', { class: 'fne-prow' }, h('span', { class: 'fne-plabel', title: title || label }, label))
  function blendRow(a) {
    const s = h('select', {}, Object.entries(BLEND).map(([v, t]) => h('option', { value: v }, t))); s.value = String(num(a.blendMode))
    s.onchange = () => { before(); a.blendMode = Number(s.value); changed(); render() }
    const r = prow('blendMode'); r.append(s); return r
  }
  function intRow(a, k) {
    const i = h('input', { type: 'number', value: num(a[k]), class: 'fne-num wide' })
    i.onchange = () => { before(); a[k] = Number(i.value); changed(); render() }
    const r = prow(k); r.append(i); return r
  }
  function boolRow(a, k) {
    const c = h('input', { type: 'checkbox', checked: a[k] }); c.onchange = () => { before(); a[k] = c.checked; changed() }
    const r = prow(k); r.append(c); return r
  }
  // slider + number box; animated values are scaled as a whole curve, the slider shows the peak
  function slider(cur, apply, digits) {
    const range = h('input', { type: 'range', min: Math.min(0, cur), max: niceMax(cur), step: 'any', value: cur })
    const box = h('input', { type: 'number', step: 'any', class: 'fne-num', value: +cur.toFixed(digits) })
    range.addEventListener('pointerdown', before)
    range.addEventListener('change', () => changed())
    range.oninput = () => { apply(Number(range.value)); box.value = +Number(range.value).toFixed(digits); changed(true) }
    box.onchange = () => { before(); const x = Number(box.value); if (x > Number(range.max)) range.max = niceMax(x); range.value = x; apply(x); changed() }
    return [range, box]
  }
  function scalarRow(a, k) {
    const anim = animated(a[k])
    const r = prow(k + (anim ? ' (animated, peak)' : ''), anim ? 'Animated: the slider scales the whole curve and shows its peak.' : k)
    r.append(...slider(peakOf(a[k]), x => {
      const now = a[k]
      if (!isProp(now)) a[k] = x; else { const p = peakOf(now); p ? now.scale(x / p) : (a[k] = x) }
    }, 4))
    if (anim && a[k].keyframes) {
      let ed = null
      r.append(btn(`${a[k].keyframes.length} keys`, 'Edit the keyframes of this curve', false, () => { if (ed) { ed.remove(); ed = null } else { ed = keyEditor(a, k); r.after(ed) } }))
    }
    return r
  }
  function colorRow(a, k) {
    const anim = animated(a[k])
    const r = prow(k + (anim ? ' (animated)' : ''), anim ? 'Animated colour: the sliders scale every keyframe.' : k)
    const pick = h('input', { type: 'color', value: toHex(colorAt0(a[k])) })
    pick.addEventListener('pointerdown', before)
    pick.addEventListener('change', () => changed())
    pick.oninput = () => {
      const rgb = fromHex(pick.value), now = a[k]
      if (Array.isArray(now)) a[k] = [...rgb, now[3]]; else now.scale([0, 0, 0, 1]).add([...rgb, 0])
      changed(true)
    }
    const part = (label, chan) => h('span', { class: 'fne-sub2' }, label, ...slider(colorPeak(a[k], chan), x => {
      const now = a[k], p = colorPeak(now, chan)
      if (Array.isArray(now)) {
        if (chan === 'a') a[k] = [now[0], now[1], now[2], x]
        else { const f = p ? x / p : 0; a[k] = p ? [now[0] * f, now[1] * f, now[2] * f, now[3]] : [x, x, x, now[3]] }
      } else if (p) { const f = x / p; now.scale(chan === 'a' ? [1, 1, 1, f] : [f, f, f, 1]) }
      else now.add(chan === 'a' ? [0, 0, 0, x] : [x, x, x, 0])
      if (chan === 'rgb') pick.value = toHex(colorAt0(a[k]))
    }, 3))
    r.append(pick, part('brightness', 'rgb'), part('alpha', 'a'))
    return r
  }

  render()
  return {
    render,
    setFXR(f) { fxr = f; vis = { off: [], solo: [] }; render() },
    get visibility() { return { off: [...vis.off], solo: [...vis.solo] } },
    get fieldMode() { return mode },
    set fieldMode(m) { mode = m; render() },
    setVisibility(v) { vis = { off: [...(v.off ?? [])], solo: [...(v.solo ?? [])] }; render() },
  }
}
