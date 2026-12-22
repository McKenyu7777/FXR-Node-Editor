# FXR Node Editor

![demo](screenshots/demo.png)

This covers two features I'd like to see in FXR Playground:

1. **Node editor.** Every node gets a card, including nodes that don't draw anything, like Node Emitters. Every field can be edited:
   - numbers have a slider and a number box
   - colours have a picker with brightness and alpha sliders
   - enums have dropdowns
   - vectors have x/y/z boxes
   - animated curves have a keyframe list
   - booleans have checkboxes

   The fields are grouped into **Appearance**, **Behaviour** and **All fields**.
2. **Node isolation.** **Disable** and **Solo** hide nodes in the live game preview without changing the file.

Everything is in one file, `src/fxr-node-editor.js` (about 360 lines), plus `src/fxr-node-editor.css`. The only dependency is `@cccode/fxr`. There is no framework.

## Try it
Open `demo/index.html` in Chrome, pick the game, and open an .fxr. You can edit nodes, use Undo, and download either the edited FXR or the "preview copy" (what Disable/Solo would send to the game).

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
  - **Appearance** shows only the appearance slot, and only its main fields: blendMode, textures, colours, multipliers, bloom, width/height and alpha thresholds. The `MAIN_KEYS` list sets which fields count as main.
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
  - `attachment`, `orientation` and `direction` are dropdowns that list the enum names from @cccode/fxr.
  - Vectors such as `offset` and `rotation` get x/y/z number boxes.
- **Animated values:**
  - The slider shows the peak, and moving it scales the whole curve with `Property.scale()`, so the shape stays the same.
  - The **N keys** button opens the keyframe list, where you can edit each time and value, add a key or remove one.
  - Random or special curves with no keyframes point you to the JSON.
- **Colours:** brightness is the HDR peak of RGB, so values above 1 are kept. Brightness and alpha scale every keyframe of an animated colour.
- **Node colour** changes the hue of every colour in the node through `node.recolor()`, keeping each colour's brightness and alpha. It skips Distortion and RadialBlur.

### Disable / Solo (`nodeVisibility`, `previewCopy`)
- Neither one ever changes the FXR you are editing.
- `previewCopy(fxr, game, {off, solo})` copies the FXR and zeroes `alphaMultiplier`, `diffuseMultiplier` and `specularMultiplier` on every visual action of the hidden nodes.
- The node tree keeps its shape, so state configs, emitters and timing stay the same.
- Send the copy to fxr_ws_reloader instead of the real FXR.
- Node numbers change when a node is deleted, so a delete clears Disable/Solo.

## API
```js
import { mountNodeEditor, previewCopy, nodeVisibility } from './fxr-node-editor.js'
const ed = mountNodeEditor(element, {
  fxr,
  onBeforeEdit() {},          // take an undo snapshot here
  onChange({ live }) {},      // live = true while a slider is dragged (good moment for a live reload)
  onVisibilityChange(vis) {}, // { off: [node numbers], solo: [node numbers] }
})
ed.setFXR(fxr); ed.render(); ed.visibility; ed.setVisibility({ off, solo })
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
