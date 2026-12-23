<script setup lang="ts">
// Vue 3 wrapper for the node editor. Feed it an FXR and the active state, like the Dashboard:
//
//   <FXRNodeEditor
//     :fxr="file.fxr" :game="file.game" :active-state="activeState"
//     @change="({ live }) => { if (!live) softSaveFXR(file.fxr, file.path) }"
//     @visibility-change="vis => reloadWith(previewCopy(file.fxr, file.game, vis))"
//   />
//
// The FXR is edited in place (toRaw is used so Vue's proxy doesn't wrap the library objects).
import { onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import type { FXR, Game } from '@cccode/fxr'
import { mountNodeEditor, type FieldMode, type FXRDocs, type NodeEditor, type NodeVisibility } from '../src/fxr-node-editor.js'
import '../src/fxr-node-editor.css'

const props = withDefaults(defineProps<{
  fxr: FXR
  game: Game
  activeState?: number | null
  fieldMode?: FieldMode
  locale?: string
  docs?: FXRDocs | string | false
  /** Map the colours to FXR Playground's --color-* variables. */
  playgroundTheme?: boolean
}>(), {
  activeState: null,
  fieldMode: 'appearance',
  locale: 'en-US',
  playgroundTheme: true,
})

const emit = defineEmits<{
  /** Before any edit: take an undo snapshot here. */
  beforeEdit: []
  /** After an edit. live = true while a number is being dragged (good for a live reload, bad for saving). */
  change: [e: { live: boolean }]
  /** Disable / Solo changed (preview only, never saved into the FXR). */
  visibilityChange: [vis: NodeVisibility]
}>()

const el = ref<HTMLElement>()
let ed: NodeEditor | null = null

onMounted(() => {
  ed = mountNodeEditor(el.value!, {
    fxr: toRaw(props.fxr),
    game: props.game,
    activeState: props.activeState,
    fieldMode: props.fieldMode,
    locale: props.locale,
    docs: props.docs,
    onBeforeEdit: () => emit('beforeEdit'),
    onChange: e => emit('change', e),
    onVisibilityChange: vis => emit('visibilityChange', vis),
  })
})
onBeforeUnmount(() => { ed?.destroy(); ed = null })

watch(() => [props.fxr, props.game] as const, ([f, g]) => ed?.setFXR(toRaw(f), g))
watch(() => props.activeState, s => { if (ed) ed.activeState = s })
watch(() => props.fieldMode, m => { if (ed) ed.fieldMode = m })
watch(() => props.locale, l => { if (ed) ed.locale = l })

defineExpose({
  /** Re-render after the FXR was changed somewhere else (e.g. in the JSON view). */
  render: () => ed?.render(),
  get visibility() { return ed?.visibility ?? { off: [], solo: [] } },
  setVisibility: (v: Partial<NodeVisibility>) => ed?.setVisibility(v),
})
</script>

<template>
  <div :class="['fne-host', { 'fne-playground': playgroundTheme }]">
    <div ref="el" class="fne-inner" />
  </div>
</template>

<style scoped>
.fne-host, .fne-inner { height: 100%; min-height: 0; }
</style>
