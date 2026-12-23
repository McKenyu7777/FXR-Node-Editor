# FXR Node Editor

![demo](screenshots/demo.png)

This covers two features I'd like to see in FXR Playground:

1. **Node editor.** Every node gets a card, including nodes that don't draw anything, like Node Emitters. Every field can be edited:
   - numbers are boxes you can type in or drag left/right to scrub (Shift = fine, Ctrl = coarse, arrow keys step)
   - colours have a swatch plus B (brightness) and A (alpha) boxes
   - enums have dropdowns, booleans are toggles
   - vectors have x/y/z boxes
   - any field the game can animate has a **+ curve** button that turns it into keyframes
   - animated curves have a key editor: curve type (Stepped, Linear, Hermite, Bezier), loop, and time/value columns

   The fields are grouped into **Appearance**, **Behaviour** and **All fields**.
2. **Node isolation.** **Disable** and **Solo** hide nodes in the live game preview without changing the file.

Everything is in one file, `src/fxr-node-editor.js` (about 590 lines), plus `src/fxr-node-editor.css` and its types in `src/fxr-node-editor.d.ts`. The only dependency is `@cccode/fxr`; there is no framework. `vue/FXRNodeEditor.vue` is an optional Vue 3 wrapper.

## Try it
Open `demo/index.html` in Chrome, pick the game, and open an .fxr. The bar also has the active state and the description language. You can edit nodes, use Undo, and download either the edited FXR or the "preview copy" (what Disable/Solo would send to the game).

## How it works

### Node list (left)
- Nodes are listed depth-first and numbered from 1 (the root).
- Nodes that draw something are labelled with their action types and texture IDs, e.g. `8. BillboardEx 10030`.
- Each row has three buttons:
  - **●** Disable/enable the node and its children.
  - **S** Solo. More than one node can be soloed at once.
  - **✕** Delete the node and its children.
- Clicking a row scrolls to that node's card.

### Node cards (right)
- Every node has a card. The card shows the node's config slots in order (`SLOTS` in the code), and each slot is one panel.
- **Fields** filter at the top:
  - **Appearance** shows only the appearance slot, with its main fields in groups (`GROUPS` in the code):
    - **Texture:** texture, normalMap (left) and blendMode (right)
    - **Colour:** color1-3 (left) and rgbMultiplier, alphaMultiplier (right)
    - **Glow:** bloomColor and bloom
    - **Size:** width and height
    - **Edges & lighting** (folds away): lighting, shadowDarkness, unk_ds3_f2_10, specular, glossiness, alpha thresholds, depth blend

    Each group has a left and a right column that stack into one when the panel is narrow (about half a screen). Field names are the real @cccode/fxr names; hovering a name with a **?** shows a short tip.
  - **Behaviour** shows every other slot with all of its fields. That covers:
    - node and particle lifetime: duration, delay, attachment
    - node transform: offset, rotation
    - emitter: interval, perEmission, totalEmissions
    - emitter shape: point, disk, sphere, box and so on, with radius and size
    - direction spread
    - particle modifier: speed, scale, colour
    - node and particle movement
    - force movement
    - sound
  - **All fields** shows every slot with every field, including the unknown ones and the root node's actions.
- **Type picker:** each slot header has a dropdown of the action types that the slot can hold. Some examples:
  - Appearance None → BillboardEx gives a texture-less node something to draw.
  - PointEmitterShape → SphereEmitterShape changes where things spawn.
  - Particle movement None → ParticleAccelerationRandomTurns adds wandering motion.
- **Node Emitter nodes:** they have no appearance slot, because they spawn their child nodes. Their card has **+ Add billboard child node**, which adds a Basic node with a BillboardEx that uses Add blend and faces the camera.
- **Field types:**
  - `attachment`, `orientation`, `direction` and `lighting` are dropdowns that list the enum names from @cccode/fxr.
  - Vectors such as `offset` and `rotation` get x/y/z number boxes.
- **Animated values:**
  - The number shows the peak, and changing it scales the whole curve with `Property.scale()`, so the shape stays the same.
  - **+ curve** appears on every field that is a property for the chosen game (from `getActionGameData(type, game)`), except texture and blend IDs. It turns the value into a Linear curve with keys at 0 s and 1 s.
  - The **curve · N keys** button opens the key editor:
    - **Curve** type: Stepped (jumps), Linear, Hermite (smooth) or Bezier. Switching keeps the keys; Hermite tangents and Bezier control points are kept but not edited here.
    - **loop** repeats the curve; **Make static** turns it back into a fixed value (the first key).
    - Columns are labelled **time (s)** and the value parts (r g b a, x y z or value). Keys are numbered; a curve keeps at least 2.
  - The key editor stays open when the card re-renders.
  - Random or special curves with no keyframes point you to the JSON.
- **StaticNodeTransform / RandomNodeTransform** offset and rotation are fixed fields in the format, so they can't take keyframes. Their panel has **+ Animate position**, which moves the offset into a NodeTranslation curve in Node movement (only when Node movement is empty).
- **Colours:** brightness is the HDR peak of RGB, so values above 1 are kept. Brightness and alpha scale every keyframe of an animated colour.
- **Node colour** changes the hue of every colour in the node through `node.recolor()`, keeping each colour's brightness and alpha. It skips Distortion and RadialBlur.

### Disable / Solo (`nodeVisibility`, `previewCopy`)
- Neither one ever changes the FXR you are editing.
- `previewCopy(fxr, game, {off, solo})` copies the FXR and zeroes `alphaMultiplier`, `diffuseMultiplier` and `specularMultiplier` on every visual action of the hidden nodes.
- The node tree keeps its shape, so state configs, emitters and timing stay the same.
- Send the copy to fxr_ws_reloader instead of the real FXR.
- Node numbers change when a node is deleted, so a delete clears Disable/Solo.

## Using it in FXR Playground (Vue)
`vue/FXRNodeEditor.vue` is a typed Vue 3 wrapper (`<script setup lang="ts">`). Give it the FXR and the active state, like the Dashboard view:

```vue
<FXRNodeEditor
  :fxr="file.fxr"
  :game="file.game"
  :active-state="activeState"
  @change="({ live }) => { if (!live) softSaveFXR(file.fxr, file.path) }"
  @visibility-change="vis => { /* send previewCopy(file.fxr, file.game, vis) to the reloader */ }"
/>
```

| Prop | Type | Default | |
|---|---|---|---|
| `fxr` | `FXR` | required | edited in place (`toRaw` is applied, so Vue's proxy never wraps library objects) |
| `game` | `Game` | required | decides which fields get **+ curve** |
| `activeState` | `number \| null` | `null` | show only the config each node uses in that state (`node.getActiveConfig`) |
| `fieldMode` | `'appearance' \| 'behaviour' \| 'all'` | `'appearance'` | |
| `locale` | `string` | `'en-US'` | description language (`'zh-CN'` works too) |
| `docs` | data / base URL / `false` | fetch once | see Docs below |
| `playgroundTheme` | `boolean` | `true` | maps the colours to Playground's `--color-*` variables |

Events: `beforeEdit` (take an undo snapshot), `change({ live })` (`live` is true while a number is being dragged: good for a live reload, not for saving), `visibilityChange({ off, solo })`.
Exposed: `render()` (after the FXR changed elsewhere, e.g. the JSON view), `visibility`, `setVisibility()`.

It was type-checked with `vue-tsc` and smoke-tested in a Vue 3 app. Types for the plain JS module are in `src/fxr-node-editor.d.ts`.

## Docs
Field, action and enum descriptions come from the library's docs data, the same files FXR Playground uses for its JSON hovers:
`https://fxr-js-docs.evto.cc/data/actions.json` and `enums.json` (markdown, en-US and zh-CN).
- By default the editor fetches them once. `opts.docs` / the `docs` prop can be the data itself (`{ actions, enums }`), another base URL, or `false`. `setDocs()` and `loadDocs()` are exported too. The same files also ship in the npm package (`@cccode/fxr/dist/actions.json`), so an app can pass them in without a fetch.
- Hovering a field name with a **?** shows its description (links are clickable), its default, what its curves run over (`argument`: time, particle age, emission time) and related fields. A few practical notes from in-game testing are added in yellow.
- Hovering the **i** next to an action type shows the action's description.
- Any field the docs mark with an `enum` becomes a dropdown (BlendMode, OrientationMode, AttachMode, InitialDirection, EmitterShape, ReflectionMode, ...). Each option's tooltip is the enum member's description.
- The key editor's first column is named after the curve's argument, e.g. **particle age (s)** instead of always "time".

## Active state
With `activeState` set, each node card shows only the config that state uses, like Playground's **Active state** dropdown. Without it, every config is shown.

## API
```js
import { mountNodeEditor, previewCopy, nodeVisibility } from './fxr-node-editor.js'
const ed = mountNodeEditor(element, {
  fxr,
  game: Game.EldenRing,       // which fields can be animated
  activeState: 0,             // optional: show only the configs used in this state
  locale: 'en-US',            // optional: 'zh-CN' for Chinese descriptions
  docs: undefined,            // optional: { actions, enums }, a base URL, or false (default: fetch once)
  onBeforeEdit() {},          // take an undo snapshot here
  onChange({ live }) {},      // live = true while a number is being dragged (good moment for a live reload)
  onVisibilityChange(vis) {}, // { off: [node numbers], solo: [node numbers] }
})
ed.setFXR(fxr, game); ed.render(); ed.visibility; ed.setVisibility({ off, solo })
ed.game = Game.EldenRing; ed.activeState = 1; ed.locale = 'zh-CN'; ed.destroy()
ed.fieldMode = 'behaviour'   // 'appearance' (default) | 'behaviour' | 'all'; also opts.fieldMode
reloader.reloadFXRs([previewCopy(fxr, game, ed.visibility).toArrayBuffer(game)])
```

## Files
- `src/fxr-node-editor.js` and `src/fxr-node-editor.css`: the feature itself. The CSS uses `--fne-*` variables, so it can be themed.
- `demo/`: a small demo page. `demo.bundle.js` is `demo.js` built with esbuild together with @cccode/fxr 32.1.3, so `index.html` opens without a build step. Rebuild it with `npm install && npm run build:demo`.
- `screenshots/`: the demo, and the same feature inside my own editor.

## Testing
I tested it in headless Chrome on an Elden Ring FXR. The checks were:
- Solo on node 8 left nodes 8, 9 and 10 visible.
- In the preview copy, every other node's alphaMultiplier was 0.
- A slider edit changed the real FXR.
- Undo restored the FXR.
- Appearance / Behaviour / All fields listed 34, 77 and 429 fields on a 5-node FXR. Every node got a card, the Node Emitter included.
- Changing the emitter shape from Sphere to Disk, and adding a billboard child to the Node Emitter, both saved and read back correctly.
- There were no console errors.
