# FXR Node Editor

![demo](screenshots/demo.png)

This covers two features I'd like to see in FXR Playground:

1. **Node editor.** Every node that draws something gets a card, and every field of its visual actions can be edited. Numbers get a slider and a number box, colours get a picker with brightness and alpha sliders, blendMode is a dropdown, and booleans are checkboxes.
2. **Node isolation.** **Disable** and **Solo** hide nodes in the live game preview without changing the file.

Everything is in one file, `src/fxr-node-editor.js` (about 270 lines), plus `src/fxr-node-editor.css`. The only dependency is `@cccode/fxr`. There is no framework.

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
- There is one card for each node that has visual actions (the `VISUAL` set in the code).
- By default a card shows the main fields:
  - blendMode, textures, colours, multipliers, bloom, width and height, and alpha thresholds.
  - The `MAIN_KEYS` list sets which fields count as main.
- "Show every field" lists every property of the action.
- Animated properties are edited at their peak value. Moving the slider scales the whole curve with `Property.scale()`, so the animation keeps its shape.
- Colour brightness is the HDR peak of RGB, so values above 1 are kept. Brightness and alpha also scale every keyframe of an animated colour.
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
- There were no console errors.
