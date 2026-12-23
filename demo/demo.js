// Demo: open an .fxr, edit it, download it; "Preview copy" shows what Disable/Solo would send to the game.
import { FXR, Game } from '@cccode/fxr'
import { mountNodeEditor, previewCopy } from '../src/fxr-node-editor.js'
let fxr, game = Game.EldenRing, name = 'edited.fxr'
const undo = []
const ed = mountNodeEditor(document.getElementById('editor'), {
  activeState: 0,
  onBeforeEdit: () => undo.push(fxr.toArrayBuffer(game)),
  onChange: ({ live }) => { if (!live) document.getElementById('status').textContent = 'Edited' },
  onVisibilityChange: vis => { document.getElementById('status').textContent = 'Preview: ' + JSON.stringify(vis) },
})
document.getElementById('open').onchange = async e => {
  const f = e.target.files[0]; name = f.name
  game = Number(document.getElementById('game').value); fxr = FXR.read(await f.arrayBuffer(), game); ed.setFXR(fxr, game)
}
document.getElementById('undo').onclick = () => { if (undo.length) { fxr = FXR.read(undo.pop(), game); const v = ed.visibility; ed.setFXR(fxr); ed.setVisibility(v) } }
const save = (buf, n) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([buf])); a.download = n; a.click() }
document.getElementById('save').onclick = () => fxr && save(fxr.toArrayBuffer(game), name)
document.getElementById('preview').onclick = () => fxr && save(previewCopy(fxr, game, ed.visibility).toArrayBuffer(game), name.replace('.fxr', '_preview.fxr'))
for (const [k, v] of Object.entries(Game)) if (typeof v === 'number' && v >= 0) document.getElementById('game').append(new Option(k, v, false, v === Game.EldenRing))
window.__demo = { get fxr() { return fxr }, ed, previewCopy, game: () => game }
document.getElementById('state').onchange = e => { ed.activeState = Number(e.target.value) }
document.getElementById('locale').onchange = e => { ed.locale = e.target.value }
