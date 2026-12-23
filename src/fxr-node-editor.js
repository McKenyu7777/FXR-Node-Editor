// fxr-node-editor.js
// Per-node editor (every field editable: drag-to-scrub numbers, colour pickers, selects, keyframe curves),
// grouped into Appearance / Behaviour / All fields, and node isolation (Disable / Solo) for @cccode/fxr.
// Only depends on @cccode/fxr. No framework.
//
//   const ed = mountNodeEditor(element, {
//     fxr,                          // an FXR instance
//     onBeforeEdit() {},            // called before any change, e.g. take an undo snapshot
//     onChange({ live }) {},        // called after a change; live=true while a slider is dragged
//     onVisibilityChange(vis) {},   // Disable/Solo changed: vis = { off: [...], solo: [...] }
//   })
//   opts.game: Game.EldenRing (default); decides which fields can be animated.
//   ed.setFXR(fxr, game); ed.render(); ed.visibility; ed.setVisibility({ off, solo }); ed.fieldMode = 'behaviour'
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
// Appearance groups: [name, left column, right column, collapsible]
const GROUPS = [
  ['Texture', ['texture', 'layer1', 'layer2', 'layer3', 'mask', 'normalMap', 'model'], ['blendMode']],
  ['Colour', ['color1', 'color2', 'color3', 'color4', 'color', 'layer1Color', 'layer2Color', 'layer3Color', 'diffuseColor', 'specularColor'],
    ['rgbMultiplier', 'alphaMultiplier', 'rgbMultiplier2', 'alphaMultiplier2', 'intensity', 'diffuseMultiplier', 'specularMultiplier']],
  ['Glow', ['bloomColor'], ['bloom', 'bloomStrength']],
  ['Size', ['width', 'radius'], ['height', 'falloffExponent']],
  ['Edges & lighting', ['lighting', 'shadowDarkness', 'unk_ds3_f2_10', 'specular', 'glossiness'], ['alphaThreshold', 'alphaFadeThreshold', 'depthBlend', 'unkDepthBlend1', 'unkDepthBlend2'], true],
]
// hover tips on field names
const HINTS = { rgbMultiplier: 'Brightness. Painted textures on Normal blend usually need 20-50 in game (tone mapping darkens them)',
  alphaMultiplier: 'Opacity multiplier', blendMode: 'Normal (2) draws the texture as painted, black included. Add (4) only brightens, so black is invisible',
  lighting: '-1 Unlit: scene light does not touch it. 0 Lit. -2 Lit with extra light', shadowDarkness: 'How dark shadows make it. Vanilla painted textures use 0',
  unk_ds3_f2_10: 'Unknown. Vanilla painted-texture billboards use 2', depthBlend: 'Soft edges where it meets geometry',
  unkDepthBlend1: 'Soft edge distance', specular: 'Specular highlight (lit only)', glossiness: 'Gloss (lit only)',
  bloom: 'Glow around bright parts', bloomColor: 'Bloom tint, multiplied by the particle colour', alphaThreshold: 'Pixels below this alpha (0-255) are cut' }
// keyframe curves
const CURVES = [['Stepped', 'Stepped (jumps)'], ['Linear', 'Linear'], ['Hermite', 'Hermite (smooth)'], ['Bezier', 'Bezier']]
const curveName = v => ({ 3: 'Stepped', 4: 'Linear', 5: 'Bezier', 6: 'Hermite' })[v.function] ?? 'Linear'
const compNames = n => n === 4 ? ['r', 'g', 'b', 'a'] : n === 3 ? ['x', 'y', 'z'] : n === 2 ? ['x', 'y'] : ['value']
const cloneVal = x => Array.isArray(x) ? [...x] : x
const zeroLike = x => Array.isArray(x) ? x.map(() => 0) : 0
const fmt = (x, d) => String(+Number(x).toFixed(d))
function makeKey(curve, pos, val, old) {
  if (curve === 'Hermite') return new L.HermiteKeyframe(pos, cloneVal(val), cloneVal(old?.t1 ?? zeroLike(val)), cloneVal(old?.t2 ?? zeroLike(val)))
  if (curve === 'Bezier') return new L.BezierKeyframe(pos, cloneVal(val), cloneVal(old?.p1 ?? val), cloneVal(old?.p2 ?? val))
  return new L.Keyframe(pos, cloneVal(val))
}
function makeCurve(curve, loop, keys, modifiers) {
  const P = { Stepped: L.SteppedProperty, Linear: L.LinearProperty, Hermite: L.HermiteProperty, Bezier: L.BezierProperty }[curve]
  const p = new P(loop, keys.map(kf => makeKey(curve, kf.position, kf.value, kf)))
  if (modifiers?.length) p.modifiers = modifiers
  return p
}
const OPEN = new WeakMap() // action -> field names whose key editor stays open across re-renders
const isOpen = (a, k) => OPEN.get(a)?.has(k)
const setOpen = (a, k, on) => { let s = OPEN.get(a); if (!s) OPEN.set(a, s = new Set()); on ? s.add(k) : s.delete(k) }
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
const ENUMS = { attachment: 'AttachMode', orientation: 'OrientationMode', direction: 'InitialDirection', lighting: 'LightingMode' } // shown as dropdowns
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

// ------------------------------------------------------------------ docs (actions.json / enums.json)
// Field and enum descriptions come from the library's docs data (markdown, en-US + zh-CN), the same data
// FXR Playground uses for its JSON hovers. Pass it in with setDocs() / opts.docs, or let loadDocs() fetch it.
export const DOCS_URL = 'https://fxr-js-docs.evto.cc/data/'
let DOCS = null, docsPromise = null
export function setDocs({ actions, enums }) {
  const byType = new Map(); for (const a of actions ?? []) byType.set(a.type, a)
  DOCS = { byType, enums: enums ?? {} }
  return DOCS
}
export function loadDocs(base = DOCS_URL) {
  return docsPromise ??= Promise.all(['actions', 'enums'].map(n => fetch(base + n + '.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json() })))
    .then(([actions, enums]) => setDocs({ actions, enums }))
    .catch(e => { docsPromise = null; throw e })
}
const actionDoc = a => DOCS?.byType.get(a.type)
const fieldDoc = (a, k) => actionDoc(a)?.properties?.[k]
const ARG = { ParticleAge: 'particle age (s)', ActiveTime: 'time (s)', EmissionTime: 'emission time (s)', ExternalValue: 'external value', Constant0: 'input' }
// tiny markdown -> DOM: links (https only), `code`, **bold**, *italic*. Everything else is text.
function md(text) {
  const out = document.createElement('span')
  const re = /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g
  let last = 0, m
  while ((m = re.exec(text))) {
    if (m.index > last) out.append(text.slice(last, m.index))
    if (m[1]) { const a = document.createElement('a'); a.href = m[2]; a.target = '_blank'; a.rel = 'noopener'; a.textContent = m[1]; out.append(a) }
    else if (m[3]) { const c = document.createElement('code'); c.textContent = m[3]; out.append(c) }
    else if (m[4]) { const b = document.createElement('b'); b.textContent = m[4]; out.append(b) }
    else { const i = document.createElement('i'); i.textContent = m[5]; out.append(i) }
    last = re.lastIndex
  }
  if (last < text.length) out.append(text.slice(last))
  return out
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
  let fxr = opts.fxr, vis = { off: [], solo: [] }, mode = opts.fieldMode ?? 'appearance', game = opts.game ?? L.Game.EldenRing, advOpen = false,
    activeState = opts.activeState ?? null, locale = opts.locale ?? 'en-US'
  const before = () => opts.onBeforeEdit?.()
  const changed = live => opts.onChange?.({ live: !!live })
  const visChanged = () => { opts.onVisibilityChange?.({ off: [...vis.off], solo: [...vis.solo] }); render() }
  const toggle = (no, kind) => { const a = vis[kind], i = a.indexOf(no); i >= 0 ? a.splice(i, 1) : a.push(no); visChanged() }
  const clearVis = () => { vis = { off: [], solo: [] }; visChanged() }

  const treeEl = h('div', { class: 'fne-list' }), cardsEl = h('div', { class: 'fne-cards' })
  container.classList.add('fne')
  const tr = d => d ? (d[locale] ?? d['en-US'] ?? '') : ''
  // docs: default is to fetch them once; opts.docs can be the data itself, a base URL, or false
  if (opts.docs && typeof opts.docs === 'object') setDocs(opts.docs)
  else if (opts.docs !== false && !DOCS) loadDocs(typeof opts.docs === 'string' ? opts.docs : undefined).then(() => render()).catch(() => {})
  // one hover card for field docs; it stays open while the pointer is on it so links can be clicked
  const tipEl = h('div', { class: 'fne-tip' }); let tipTimer = 0
  const hideTip = () => { clearTimeout(tipTimer); tipTimer = setTimeout(() => tipEl.classList.remove('on'), 120) }
  tipEl.addEventListener('mouseenter', () => clearTimeout(tipTimer)); tipEl.addEventListener('mouseleave', hideTip)
  function tipOn(el, make) {
    el.addEventListener('mouseenter', () => {
      clearTimeout(tipTimer)
      tipTimer = setTimeout(() => {
        const c = make(); if (!c) return
        tipEl.replaceChildren(c); if (!tipEl.isConnected) container.append(tipEl)
        const r = el.getBoundingClientRect(); tipEl.classList.add('on')
        const w = tipEl.offsetWidth, ht = tipEl.offsetHeight
        tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px'
        tipEl.style.top = (r.bottom + ht + 8 < innerHeight ? r.bottom + 4 : Math.max(8, r.top - ht - 4)) + 'px'
      }, 350)
    })
    el.addEventListener('mouseleave', hideTip)
  }
  function fieldTip(a, k, extra) {
    const d = fieldDoc(a, k), parts = []
    parts.push(h('div', { class: 'fne-tip-h' }, h('code', {}, k), d?.enum ? h('span', { class: 'fne-hint' }, ` ${d.enum}`) : null))
    if (d?.desc) parts.push(h('div', {}, md(tr(d.desc))))
    if (HINTS[k]) parts.push(h('div', { class: 'fne-tip-note' }, HINTS[k]))
    const meta = []
    if (d && 'default' in d) meta.push(`default ${JSON.stringify(d.default)}`)
    if (d?.argument && d.argument !== 'Constant0') meta.push(`curves run over ${ARG[d.argument] ?? d.argument}`)
    if (d?.related?.length) meta.push(`related: ${d.related.join(', ')}`)
    if (meta.length) parts.push(h('div', { class: 'fne-tip-meta' }, meta.join(' · ')))
    if (extra) parts.push(h('div', { class: 'fne-tip-meta' }, extra))
    return parts.length > 1 || extra ? h('div', {}, parts) : null
  }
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
    // with an active state, only the config that state uses is shown (like FXR Playground's Active state)
    let list = node.configs.map((c, ci) => [c, ci])
    if (activeState != null && typeof node.getActiveConfig === 'function' && node.configs.length > 1) {
      const ac = node.getActiveConfig(activeState)
      if (!ac) { out.push(h('div', { class: 'fne-hint' }, `No config of this node is active in state ${activeState}.`)); return out }
      list = [[ac, node.configs.indexOf(ac)]]
    }
    list.forEach(([c, ci]) => {
      if (node.configs.length > 1) out.push(h('div', { class: 'fne-sec small' }, activeState != null ? `Config ${ci} (active in state ${activeState})` : `State config ${ci}`))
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
    const info = h('span', { class: 'fne-qi big' }, 'i')
    tipOn(info, () => { const d = actionDoc(a); return d?.desc ? h('div', {}, h('div', { class: 'fne-tip-h' }, h('code', {}, t)), h('div', {}, md(tr(d.desc)))) : null })
    const head = h('div', { class: 'fne-acthead' }, label, sel, t !== 'None' ? info : null,
      texOf(a) ? h('span', { class: 'fne-hint' }, `s${String(texOf(a)).padStart(5, '0')}`) : null,
      'blendMode' in a ? h('span', { class: 'fne-hint' }, `blend ${BLEND[num(a.blendMode)] ?? num(a.blendMode)}`) : null)
    const wrap = h('div', { class: 'fne-act' + (t === 'None' ? ' empty' : '') }, head)
    if (t === 'None') return wrap
    if (POST.has(t)) wrap.append(h('div', { class: 'fne-hint' }, 'Distortion / radial blur: no colour.'))
    if (t === 'StaticNodeTransform' || t === 'RandomNodeTransform') {
      const tip = h('div', { class: 'fne-hint' }, `${t} values are fixed and cannot take keyframes. To move the node over time, use NodeTranslation in Node movement. `)
      if (slot === 'nodeTransform' && 'nodeMovement' in c && ActionType[c.nodeMovement.type] === 'None')
        tip.append(btn('+ Animate position', 'Sets Node movement to NodeTranslation with a 2-key curve that starts at this offset; the offset here becomes 0', false, () => {
          before()
          const off = Array.isArray(a.offset) ? [...a.offset] : [0, 0, 0], nt = new L.NodeTranslation()
          nt.translation = makeCurve('Linear', false, [{ position: 0, value: off }, { position: 1, value: [...off] }])
          c.nodeMovement = nt; a.offset = [0, 0, 0]; setOpen(nt, 'translation', true); changed(); render()
        }))
      wrap.append(tip)
    }
    wrap.append(fieldGrid(a, mode === 'appearance' ? 'main' : 'all'))
    return wrap
  }
  // ---------------------------------------------------------------- fields
  // Appearance mode: fields in groups, each with a left column (colours, textures, primary values)
  // and a right column (multipliers, blend, toggles). The columns stack when the panel is narrow.
  function fieldRow(a, k) {
    const v = a[k]
    if (k === 'blendMode') return blendRow(a)
    const en = fieldDoc(a, k)?.enum ?? ENUMS[k]
    if (k !== 'blendMode' && en && L[en] && typeof v === 'number') return enumRow(a, k, L[en], en)
    if (/^(texture|layer[123]|mask|normalMap|model)$/.test(k) && isScalar(v) && !animated(v)) return intRow(a, k)
    if (typeof v === 'boolean') return boolRow(a, k)
    if (isColor(v)) return colorRow(a, k)
    if (isScalar(v)) return scalarRow(a, k)
    if (isVec(v)) return vecRow(a, k)
    return null
  }
  function fieldGrid(a, which) {
    const keys = keysOf(a)
    if (which === 'all') {
      const grid = h('div', { class: 'fne-props' })
      for (const k of keys) { const r = fieldRow(a, k); if (r) grid.append(r) }
      if (!grid.children.length) grid.append(h('div', { class: 'fne-hint' }, 'No editable fields.'))
      return grid
    }
    const box = h('div', { class: 'fne-groups' })
    for (const [name, left, right, adv] of GROUPS) {
      const mk = list => list.filter(k => keys.includes(k)).map(k => fieldRow(a, k)).filter(Boolean)
      const Lc = mk(left), Rc = mk(right)
      if (!Lc.length && !Rc.length) continue
      const cols = h('div', { class: 'fne-cols' }, h('div', { class: 'fne-col' }, Lc), Rc.length ? h('div', { class: 'fne-col' }, Rc) : null)
      if (adv) {
        const d = h('details', { class: 'fne-group adv' }, h('summary', {}, name), cols)
        d.open = advOpen; d.addEventListener('toggle', () => { advOpen = d.open })
        box.append(d)
      } else box.append(h('div', { class: 'fne-group' }, h('div', { class: 'fne-ghead' }, name), cols))
    }
    if (!box.children.length) box.append(h('div', { class: 'fne-hint' }, 'No editable fields.'))
    return box
  }
  // Number box: type a value, or drag left/right to scrub (Shift = fine, Ctrl = coarse). Arrow keys step it.
  function dragNum(value, { onInput, onStart, onCommit, digits = 3, cls = '', title = '' } = {}) {
    const i = h('input', { type: 'text', inputmode: 'decimal', class: 'fne-dnum ' + cls, value: fmt(value, digits), title: title || 'Type a value, or drag left/right to change it (Shift = fine)' })
    let x0 = null, v0 = 0, moved = false, cur = value
    const set = x => { cur = x; i.value = fmt(x, digits) }
    i.addEventListener('pointerdown', e => {
      if (document.activeElement === i) return
      e.preventDefault(); x0 = e.clientX; v0 = Number(i.value) || 0; moved = false; i.setPointerCapture(e.pointerId)
    })
    i.addEventListener('pointermove', e => {
      if (x0 == null) return
      const dx = e.clientX - x0
      if (!moved && Math.abs(dx) < 3) return
      if (!moved) { moved = true; onStart?.(); i.classList.add('drag') }
      const x = v0 + dx * Math.max(Math.abs(v0), 1) * 0.01 * (e.shiftKey ? 0.1 : e.ctrlKey ? 10 : 1)
      set(x); onInput?.(x, true)
    })
    const end = () => { if (x0 == null) return; x0 = null; i.classList.remove('drag'); if (moved) onCommit?.(cur); else { i.focus(); i.select() } }
    i.addEventListener('pointerup', end); i.addEventListener('pointercancel', end)
    const commit = () => { const x = Number(i.value); if (!Number.isFinite(x)) { i.value = fmt(cur, digits); return } onStart?.(); set(x); onInput?.(x, false) }
    i.addEventListener('keydown', e => {
      if (e.key === 'Enter') i.blur()
      else if (e.key === 'Escape') { i.value = fmt(cur, digits); i.blur() }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const st = (e.shiftKey ? 0.01 : e.ctrlKey ? 1 : 0.1) * (e.key === 'ArrowUp' ? 1 : -1); i.value = fmt((Number(i.value) || 0) + st, digits); commit() }
    })
    i.addEventListener('change', commit)
    i.setValue = set
    return i
  }
  const commitDone = () => changed()
  function prow(a, k, title, ...ctl) {
    const has = !!(fieldDoc(a, k)?.desc || HINTS[k])
    const lab = h('span', { class: 'fne-plabel' + (has ? ' doc' : '') }, k, has ? h('span', { class: 'fne-qi' }, '?') : null)
    tipOn(lab, () => fieldTip(a, k, title))
    return h('div', { class: 'fne-prow' }, lab, h('span', { class: 'fne-ctl' }, ...ctl))
  }
  function enumRow(a, k, E, en) {
    const mem = DOCS?.enums?.[en]?.members ?? {}
    const s = h('select', {}, Object.entries(E).filter(([, v]) => typeof v === 'number').map(([n, v]) => h('option', { value: v, title: tr(mem[n]?.desc).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') }, `${n} (${v})`)))
    s.value = String(a[k]); if (s.value !== String(a[k])) { s.append(h('option', { value: a[k] }, String(a[k]))); s.value = String(a[k]) }
    s.onchange = () => { before(); a[k] = Number(s.value); changed() }
    return prow(a, k, null, s)
  }
  function blendRow(a) {
    const s = h('select', {}, Object.entries(BLEND).map(([v, t]) => h('option', { value: v }, t))); s.value = String(num(a.blendMode))
    s.onchange = () => { before(); a.blendMode = Number(s.value); changed(); render() }
    return prow(a, 'blendMode', null, s)
  }
  function intRow(a, k) {
    const i = h('input', { type: 'text', inputmode: 'numeric', value: num(a[k]), class: 'fne-dnum id' })
    i.onchange = () => { const x = parseInt(i.value); if (!Number.isFinite(x)) { i.value = num(a[k]); return } before(); a[k] = x; changed(); render() }
    const tex = /^(texture|layer[123]|mask|normalMap)$/.test(k) && num(a[k]) ? h('span', { class: 'fne-hint fne-mono' }, `s${String(num(a[k])).padStart(5, '0')}`) : null
    return prow(a, k, null, i, tex)
  }
  function boolRow(a, k) {
    const c = h('input', { type: 'checkbox', checked: a[k] }); c.onchange = () => { before(); a[k] = c.checked; changed() }
    return prow(a, k, null, h('label', { class: 'fne-switch' }, c, h('span', {})))
  }
  function scalarRow(a, k) {
    const v = a[k], anim = animated(v)
    const apply = x => { const now = a[k]; if (!isProp(now)) a[k] = x; else { const p = peakOf(now); p ? now.scale(x / p) : (a[k] = x) } }
    const d = dragNum(peakOf(v), { onStart: before, onInput: (x, dr) => { apply(x); changed(dr) }, onCommit: commitDone,
      title: anim ? 'Peak of a curve: changing it scales the whole curve. Type or drag.' : '' })
    const r = prow(a, k, anim ? 'Changes over time; the number is the peak and scales the whole curve.' : null, d)
    const cb = curveBtn(a, k, r); if (cb) r.lastChild.append(cb)
    return r
  }
  function colorRow(a, k) {
    const v = a[k], anim = animated(v)
    const pick = h('input', { type: 'color', class: 'fne-swatch', value: toHex(colorAt0(v)), title: anim ? 'Pick a hue (keeps the alpha curve)' : 'Pick a colour' })
    const part = (label, chan, tip) => {
      const apply = x => {
        const now = a[k], p = colorPeak(now, chan)
        if (Array.isArray(now)) {
          if (chan === 'a') a[k] = [now[0], now[1], now[2], x]
          else { const f = p ? x / p : 0; a[k] = p ? [now[0] * f, now[1] * f, now[2] * f, now[3]] : [x, x, x, now[3]] }
        } else if (p) { const f = x / p; now.scale(chan === 'a' ? [1, 1, 1, f] : [f, f, f, 1]) }
        else now.add(chan === 'a' ? [0, 0, 0, x] : [x, x, x, 0])
        if (chan === 'rgb') pick.value = toHex(colorAt0(a[k]))
      }
      return h('span', { class: 'fne-cpart' }, h('i', {}, label), dragNum(colorPeak(v, chan), { onStart: before, onInput: (x, dr) => { apply(x); changed(dr) }, onCommit: commitDone, title: tip }))
    }
    const br = part('B', 'rgb', 'Brightness of this colour (can go above 1). Type or drag.'), al = part('A', 'a', 'Alpha of this colour. Type or drag.')
    pick.addEventListener('pointerdown', before)
    pick.addEventListener('change', () => changed())
    pick.oninput = () => {
      const rgb = fromHex(pick.value), now = a[k]
      if (Array.isArray(now)) a[k] = [...rgb, now[3]]; else now.scale([0, 0, 0, 1]).add([...rgb, 0])
      br.querySelector('input').setValue(colorPeak(a[k], 'rgb')); changed(true)
    }
    const r = prow(a, k, anim ? 'Animated colour: B and A scale every keyframe.' : null, pick, br, al)
    const cb = curveBtn(a, k, r); if (cb) r.lastChild.append(cb)
    return r
  }
  function vecRow(a, k) {
    const v = a[k]
    const arr = Array.isArray(v) ? v : (isProp(v) && !animated(v) && Array.isArray(v.value) ? v.value : null)
    let r
    if (arr) {
      const boxes = arr.map((x, i) => dragNum(x, { title: 'xyz'[i] + ': type or drag', onStart: before, onCommit: commitDone,
        onInput: (_, dr) => { const nv = boxes.map(e => Number(e.value)); if (Array.isArray(a[k])) a[k] = nv; else a[k].value = nv; changed(dr) } }))
      r = prow(a, k, null, h('span', { class: 'fne-vec' }, boxes.map((b, i) => h('span', { class: 'fne-axis' }, h('i', {}, 'xyz'[i]), b))))
    } else r = prow(a, k, null, h('span', { class: 'fne-badge' }, 'animated'))
    const cb = curveBtn(a, k, r); if (cb) r.lastChild.append(cb)
    return r
  }

  // ---------------------------------------------------------------- keyframes
  // "+" on any field the game can animate turns it into a 2-key curve; the curve button opens the key editor.
  function canAnimate(a, k) {
    if (/^(texture|blendMode|layer[123]|mask)$/.test(k)) return false
    try { const d = L.getActionGameData(a.type, game); return [...d.properties1, ...d.properties2].includes(k) } catch { return false }
  }
  function animate(a, k) {
    const v = a[k], val = isProp(v) ? cloneVal(v.value) : cloneVal(v)
    before()
    a[k] = makeCurve('Linear', false, [{ position: 0, value: val }, { position: 1, value: cloneVal(val) }], isProp(v) ? v.modifiers : null)
    setOpen(a, k, true); changed(); render()
  }
  function curveBtn(a, k, r) {
    const v = a[k]
    if (!animated(v)) {
      if (!canAnimate(a, k)) return null
      return btn('+ curve', 'Animate: turn this value into keyframes (starts with 2 keys, at 0 s and 1 s)', false, () => animate(a, k), 'fne-addk')
    }
    if (!v.keyframes) return h('span', { class: 'fne-badge', title: 'Random or special curve: edit it as JSON' }, 'random')
    let ed = null
    const tg = btn(`curve · ${v.keyframes.length} keys`, `${curveName(v)} curve with ${v.keyframes.length} keys. Click to edit.`, false, () => {
      if (ed) { ed.remove(); ed = null; tg.classList.remove('on'); setOpen(a, k, false) } else open()
    })
    const open = () => { ed = keyEditor(a, k); r.after(ed); tg.classList.add('on'); setOpen(a, k, true) }
    if (isOpen(a, k)) queueMicrotask(open)
    return tg
  }
  function keyEditor(a, k) {
    const v = a[k]
    if (!v?.keyframes) return h('div', { class: 'fne-keys' }, h('span', { class: 'fne-hint' }, 'Random or special curve: edit it as JSON.'))
    const n = Array.isArray(v.keyframes[0]?.value) ? v.keyframes[0].value.length : 1
    const box = h('div', { class: 'fne-keys' })
    const draw = () => {
      box.replaceChildren()
      const cur = curveName(v)
      const sel = h('select', { title: 'How the value moves between keys' }, CURVES.map(([c, t]) => h('option', { value: c }, t)))
      sel.value = cur
      sel.onchange = () => { before(); a[k] = makeCurve(sel.value, v.loop, v.keyframes, v.modifiers); setOpen(a, k, true); changed(); render() }
      const loop = h('input', { type: 'checkbox', checked: !!v.loop }); loop.onchange = () => { before(); v.loop = loop.checked; changed() }
      box.append(h('div', { class: 'fne-khead' }, 'Curve', sel,
        h('label', { class: 'fne-kloop', title: 'Repeat the curve for as long as the effect lives' }, h('span', { class: 'fne-switch' }, loop, h('span', {})), 'loop'),
        btn('Make static', 'Remove the animation and keep the first key as a fixed value', false, () => { before(); a[k] = cloneVal(v.keyframes[0].value); setOpen(a, k, false); changed(); render() })))
      const extra = cur === 'Hermite' ? 'tangents kept' : cur === 'Bezier' ? 'control points kept' : ''
      box.append(h('div', { class: 'fne-krow fne-kcols' }, h('span', { class: 'fne-ki' }), h('span', { class: 'fne-kt', title: 'What the curve runs over' }, ARG[fieldDoc(a, k)?.argument] ?? 'time (s)'), h('span', { class: 'fne-karrow' }),
        ...compNames(n).map(c => h('span', { class: 'fne-kc' }, c)), h('span', { class: 'fne-kx' }, extra)))
      v.keyframes.forEach((kf, i) => {
        const t = dragNum(kf.position, { cls: 'fne-kt', title: 'Time in seconds. Type or drag.', onStart: before, onCommit: commitDone, onInput: (x, dr) => { kf.position = Math.max(0, x); changed(dr) } })
        const vals = Array.isArray(kf.value) ? kf.value : [kf.value]
        const vb = vals.map((x, j) => dragNum(x, { cls: 'fne-kc', title: compNames(n)[j] + ': type or drag', onStart: before, onCommit: commitDone,
          onInput: (y, dr) => { if (Array.isArray(kf.value)) kf.value[j] = y; else kf.value = y; changed(dr) } }))
        const del = btn('✕', v.keyframes.length < 3 ? 'A curve needs at least 2 keys' : 'Remove this key', false, () => { if (v.keyframes.length < 3) return; before(); v.keyframes.splice(i, 1); changed(); draw() }, 'del')
        del.disabled = v.keyframes.length < 3
        box.append(h('div', { class: 'fne-krow' }, h('span', { class: 'fne-ki' }, `${i + 1}`), t, h('span', { class: 'fne-karrow' }, '→'), ...vb, del))
      })
      box.append(btn('+ key', 'Add a key 0.1 s after the last one, with the same value', false, () => {
        before(); const last = v.keyframes[v.keyframes.length - 1]; v.keyframes.push(makeKey(cur, last.position + 0.1, last.value, last)); changed(); draw()
      }))
    }
    draw(); return box
  }

  render()
  return {
    render,
    setFXR(f, g) { fxr = f; if (g != null) game = g; vis = { off: [], solo: [] }; render() },
    get game() { return game },
    set game(g) { game = g; render() },
    get activeState() { return activeState },
    set activeState(i) { activeState = i; render() },
    get locale() { return locale },
    set locale(l) { locale = l; render() },
    destroy() { tipEl.remove(); container.replaceChildren(); container.classList.remove('fne') },
    get visibility() { return { off: [...vis.off], solo: [...vis.solo] } },
    get fieldMode() { return mode },
    set fieldMode(m) { mode = m; render() },
    setVisibility(v) { vis = { off: [...(v.off ?? [])], solo: [...(v.solo ?? [])] }; render() },
  }
}
