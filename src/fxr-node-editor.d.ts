import type { FXR, Game, Node } from '@cccode/fxr'

/** Node numbers are depth-first from the root (root = 1). */
export type NodeVisibility = {
  /** Disabled nodes (their children are hidden too). */
  off: number[]
  /** If any, only these nodes and their children are visible. */
  solo: number[]
}

export type FieldMode = 'appearance' | 'behaviour' | 'all'

/** The docs data from https://fxr-js-docs.evto.cc/data/ (actions.json and enums.json). */
export type FXRDocs = {
  actions: any[]
  enums: Record<string, any>
}

export type NodeEditorOptions = {
  /** The FXR to edit. It is edited in place. */
  fxr?: FXR
  /** Decides which fields can be animated (+ curve). Default: Game.EldenRing. */
  game?: Game
  /** Show only the config each node uses in this state. Default: null = show every config. */
  activeState?: number | null
  /** 'appearance' (default) | 'behaviour' | 'all' */
  fieldMode?: FieldMode
  /** Description language. Default 'en-US'. */
  locale?: 'en-US' | 'zh-CN' | string
  /**
   * Field descriptions. Default: fetch actions.json / enums.json from the docs site once.
   * Pass the data itself, another base URL, or false for none.
   */
  docs?: FXRDocs | string | false
  /** Called before any change, e.g. to take an undo snapshot. */
  onBeforeEdit?(): void
  /** Called after a change. live = true while a number is being dragged. */
  onChange?(e: { live: boolean }): void
  /** Disable / Solo changed. Never changes the FXR itself. */
  onVisibilityChange?(vis: NodeVisibility): void
}

export interface NodeEditor {
  render(): void
  setFXR(fxr: FXR, game?: Game): void
  game: Game
  activeState: number | null
  fieldMode: FieldMode
  locale: string
  readonly visibility: NodeVisibility
  setVisibility(vis: Partial<NodeVisibility>): void
  /** Removes the editor's DOM and hover card. */
  destroy(): void
}

export function mountNodeEditor(container: HTMLElement, opts?: NodeEditorOptions): NodeEditor

/** Which nodes are visible for a Disable / Solo setting. */
export function nodeVisibility(root: Node, vis?: Partial<NodeVisibility>): Map<Node, {
  no: number
  visible: boolean
  off: boolean
  solo: boolean
  offAbove: boolean
}>

/**
 * A copy of the FXR for the live preview: hidden nodes keep their place in the tree,
 * but their visual actions get 0 alpha / diffuse / specular multipliers.
 * Returns the FXR itself if nothing is hidden.
 */
export function previewCopy(fxr: FXR, game: Game, vis?: Partial<NodeVisibility>): FXR

export const DOCS_URL: string
export function setDocs(docs: FXRDocs): unknown
export function loadDocs(baseURL?: string): Promise<unknown>
