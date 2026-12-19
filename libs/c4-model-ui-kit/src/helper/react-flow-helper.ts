import {
  Edge as EdgeType,
  Node as NodeType,
  NodeChange,
  XYPosition,
} from '@xyflow/react'
import { ForwardedRef } from 'react'

import {
  C4DiagramCanvasCommands,
  C4Node,
} from '../components/v2/C4DiagramCanvas/C4DiagramCanvas'
import { BOX } from '../styles/style-constants'

export type Extent = { minX: number; minY: number; maxX: number; maxY: number }

export function calculateScale(
  initialWidth: number,
  newWidth: number,
  initialHeight?: number,
  newHeight?: number,
): number {
  if (initialHeight === undefined || newHeight === undefined) {
    return newWidth / initialWidth
  }
  const scaleX = newWidth / initialWidth
  const scaleY = newHeight / initialHeight

  // They should be equal if aspect ratio is locked; average guards against float drift
  return (scaleX + scaleY) / 2
}

export function editableNode<T extends Record<string, unknown>>(
  node: NodeType<T>,
  _editable?: boolean,
): NodeType<T> {
  const editable = _editable !== undefined ? _editable : true // Default to editable if not specified
  // Return a new object with updated properties. In this way, we don't mutate the original object, which is important for React's state management and rendering.
  return {
    ...node,
    draggable: editable,
    selectable: editable,
    connectable: editable,
  }
}

export function readOnlyNode<T extends Record<string, unknown>>(
  node: NodeType<T>,
  readOnly?: boolean,
): NodeType<T> {
  // Default to readOnly false if not specified
  if (readOnly === undefined) readOnly = false
  // Return a new object with updated properties. In this way, we don't mutate the original object, which is important for React's state management and rendering.
  return {
    ...node,
    draggable: !readOnly,
    selectable: !readOnly,
    connectable: !readOnly,
    data: {
      ...node.data,
      readOnly,
    },
  }
}

export function readOnlyEdge<T extends Record<string, unknown>>(
  edge: EdgeType<T>,
  readOnly?: boolean,
): EdgeType<T> {
  // Default to readOnly false if not specified
  if (readOnly === undefined) readOnly = false
  // Return a new object with updated properties. In this way, we don't mutate the original object, which is important for React's state management and rendering.
  return {
    ...edge,
    selectable: !readOnly,
    reconnectable: !readOnly,
  }
}

export function canvasRefToInstance(
  c4DiagramCanvasRef: ForwardedRef<C4DiagramCanvasCommands> | undefined,
) {
  let c4DiagramCanvasInstance: C4DiagramCanvasCommands | null | undefined = null
  if (typeof c4DiagramCanvasRef === 'function') {
    throw new Error('C4DiagramCanvas not initialized yet')
  } else {
    c4DiagramCanvasInstance = c4DiagramCanvasRef?.current
  }
  return c4DiagramCanvasInstance
}

export function toRelativePosition(
  abs: XYPosition,
  parentPosition: XYPosition | undefined,
): XYPosition {
  if (!parentPosition) {
    return abs
  }
  return {
    x: abs.x - parentPosition.x,
    y: abs.y - parentPosition.y,
  }
}

export function getAbsoluteNodePosition(
  node: C4Node | undefined,
  nodesById: Map<string, C4Node> | undefined,
): { x: number; y: number } | undefined {
  if (!node || !nodesById) return
  let { x, y } = node.position
  let parentId = node.parentId
  const seen = new Set<string>() // guards against a broken cycle

  while (parentId && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = nodesById.get(parentId)
    if (!parent) break
    x += parent.position.x
    y += parent.position.y
    parentId = parent.parentId
  }
  return { x, y }
}

/**
 * React Flow stores the position of a child node relative to its parent, while
 * diagram element specs store absolute canvas coordinates. Use the absolute
 * position computed by React Flow for the internal node. Fall back to the
 * position helpers for nodes that are not part of a live canvas (e.g. SSR).
 */
export function getAbsoluteNodePositionFromCanvas(
  node: C4Node | undefined,
  c4DiagramCanvasRef: ForwardedRef<C4DiagramCanvasCommands> | undefined,
): { x: number; y: number } {
  if (!node) return { x: 0, y: 0 }
  const rfInstance = canvasRefToInstance(c4DiagramCanvasRef)
  const internalPosition =
    rfInstance?.getInternalNodeById(node.id)?.internals.positionAbsolute
  if (internalPosition) return internalPosition

  const nodes = rfInstance?.getNodes?.()
  return (
    getAbsoluteNodePosition(
      node,
      nodes ? new Map(nodes.map((n) => [n.id, n])) : undefined,
    ) ?? node.position
  )
}

/** Bounding box of the children, or undefined if any child is not measured yet. */
export function childrenExtent(children: C4Node[]): Extent | undefined {
  const extent = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  }
  for (const c of children) {
    const w = c.width ?? c.measured?.width
    const h = c.height ?? c.measured?.height
    if (w === undefined || h === undefined) return undefined
    extent.minX = Math.min(extent.minX, c.position.x)
    extent.minY = Math.min(extent.minY, c.position.y)
    extent.maxX = Math.max(extent.maxX, c.position.x + w)
    extent.maxY = Math.max(extent.maxY, c.position.y + h)
  }
  return extent
}

export function resizeParentsToFitChildren(
  nodes: C4Node[],
  parentIds: Set<string>,
): C4Node[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))

  const childrenOf = new Map<string, string[]>()
  for (const n of nodes) {
    if (!n.parentId) continue
    const siblings = childrenOf.get(n.parentId)
    if (siblings) siblings.push(n.id)
    else childrenOf.set(n.parentId, [n.id])
  }

  // Ancestor chain, nearest first (cycle-safe)
  const ancestorsOf = (id: string): string[] => {
    const chain: string[] = []
    let parentId = byId.get(id)?.parentId
    while (parentId && !chain.includes(parentId)) {
      chain.push(parentId)
      parentId = byId.get(parentId)?.parentId
    }
    return chain
  }

  // The given parents plus all their ancestors, deepest first
  const affected = new Set(
    [...parentIds].flatMap((id) => [id, ...ancestorsOf(id)]),
  )
  const ordered = [...affected]
    .filter((id) => byId.has(id))
    .map((id) => ({ id, depth: ancestorsOf(id).length }))
    .sort((a, b) => b.depth - a.depth)

  for (const { id } of ordered) {
    const parent = byId.get(id)!
    // byId is updated as we go, so this sees children already resized/shifted
    const children = (childrenOf.get(id) ?? []).map((cid) => byId.get(cid)!)

    const extent = children.length
      ? childrenExtent(children)
      : { minX: 0, minY: 0, maxX: 0, maxY: 0 }
    if (!extent) continue // some child not measured yet

    const scaleX = parent.data.scaleX ?? 1
    const scaleY = parent.data.scaleY ?? 1
    const paddingX = BOX.SIZES.PADDING_BOTTOM * scaleX
    const paddingY = BOX.SIZES.PADDING_BOTTOM * scaleY

    const shiftX = children.length ? extent.minX - paddingX / 2 : 0
    const shiftY = children.length ? extent.minY - paddingY / 2 : 0
    const width = Math.max(
      BOX.SIZES.WIDTH * scaleX,
      extent.maxX - extent.minX + paddingX,
    )
    const height = Math.max(
      BOX.SIZES.MIN_HEIGHT * scaleY,
      extent.maxY - extent.minY + paddingY,
    )

    if (
      parent.width === width &&
      parent.height === height &&
      !shiftX &&
      !shiftY
    ) {
      continue
    }

    byId.set(id, {
      ...parent,
      position: {
        x: parent.position.x + shiftX,
        y: parent.position.y + shiftY,
      },
      width,
      height,
    })

    // Offset the children so their absolute positions don't change
    if (shiftX || shiftY) {
      for (const child of children) {
        byId.set(child.id, {
          ...child,
          position: {
            x: child.position.x - shiftX,
            y: child.position.y - shiftY,
          },
        })
      }
    }
  }

  // Preserves order, and untouched nodes keep their identity (no extra re-renders)
  return nodes.map((n) => byId.get(n.id) ?? n)
}

export type NodeScale = { scaleX: number; scaleY: number }

/**
 * Returns the scale factor applied to every node that is being resized right now
 * (i.e. the `dimensions` changes emitted while dragging a `NodeResizer` handle).
 */
export function resizedNodesScales(
  changes: NodeChange<C4Node>[],
  before: C4Node[],
  after: C4Node[],
): Map<string, NodeScale> {
  const beforeById = new Map(before.map((n) => [n.id, n]))
  const afterById = new Map(after.map((n) => [n.id, n]))
  const scales = new Map<string, NodeScale>()

  for (const change of changes) {
    if (change.type !== 'dimensions') continue
    if (change.resizing !== true) continue
    if (!change.setAttributes) continue

    const oldNode = beforeById.get(change.id)
    const newNode = afterById.get(change.id)
    if (!oldNode || !newNode) continue

    const oldWidth = oldNode.width ?? oldNode.measured?.width
    const oldHeight = oldNode.height ?? oldNode.measured?.height
    const newWidth = newNode.width ?? newNode.measured?.width
    const newHeight = newNode.height ?? newNode.measured?.height
    if (
      oldWidth === undefined ||
      oldHeight === undefined ||
      newWidth === undefined ||
      newHeight === undefined
    ) {
      continue
    }

    const scaleX = oldWidth === 0 ? 1 : newWidth / oldWidth
    const scaleY = oldHeight === 0 ? 1 : newHeight / oldHeight
    if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY)) continue
    if (scaleX <= 0 || scaleY <= 0) continue
    if (scaleX === 1 && scaleY === 1) continue

    scales.set(change.id, { scaleX, scaleY })
  }

  return scales
}

/**
 * Scales the whole subtree of every node that is being resized, so that resizing
 * a parent (e.g. a boundary or a deployment node) also resizes its children.
 *
 * Since children positions are relative to their parent, scaling every descendant
 * local position/size by the same factor is equivalent to scaling the subtree
 * around the resize anchor. The node scale (`data.scaleX`/`data.scaleY`) is scaled
 * too, so that the node content (text, borders, etc.) grows/shrinks as well.
 */
export function scaleChildrenOfResizedParents(
  changes: NodeChange<C4Node>[],
  before: C4Node[],
  after: C4Node[],
): C4Node[] {
  const resizedScales = resizedNodesScales(changes, before, after)
  if (!resizedScales.size) return after

  const beforeById = new Map(before.map((n) => [n.id, n]))
  const afterById = new Map(after.map((n) => [n.id, n]))

  // Parent -> children lookup. Structure doesn't change during a resize.
  const childrenOf = new Map<string, string[]>()
  for (const n of before) {
    if (!n.parentId) continue
    const siblings = childrenOf.get(n.parentId)
    if (siblings) siblings.push(n.id)
    else childrenOf.set(n.parentId, [n.id])
  }

  const isDescendantOfResized = (id: string): boolean => {
    const seen = new Set<string>()
    let parentId = beforeById.get(id)?.parentId
    while (parentId && !seen.has(parentId)) {
      if (resizedScales.has(parentId)) return true
      seen.add(parentId)
      parentId = beforeById.get(parentId)?.parentId
    }
    return false
  }

  const updates = new Map<string, C4Node>()
  for (const [rootId, { scaleX, scaleY }] of resizedScales) {
    // A node can be both a descendant of another resized node and resized itself.
    // In that case, its scale is already applied while scaling the ancestor subtree.
    if (isDescendantOfResized(rootId)) continue

    const stack = [...(childrenOf.get(rootId) ?? [])]
    while (stack.length) {
      const id = stack.pop()
      if (id === undefined) break
      const oldNode = beforeById.get(id)
      const currentNode = updates.get(id) ?? afterById.get(id)
      if (!oldNode || !currentNode) continue

      const oldWidth = oldNode.width ?? oldNode.measured?.width
      const oldHeight = oldNode.height ?? oldNode.measured?.height

      updates.set(id, {
        ...currentNode,
        position: {
          x: oldNode.position.x * scaleX,
          y: oldNode.position.y * scaleY,
        },
        width: oldWidth === undefined ? currentNode.width : oldWidth * scaleX,
        height:
          oldHeight === undefined ? currentNode.height : oldHeight * scaleY,
        data: {
          ...currentNode.data,
          scaleX: (oldNode.data.scaleX ?? 1) * scaleX,
          scaleY: (oldNode.data.scaleY ?? 1) * scaleY,
        },
      })

      stack.push(...(childrenOf.get(id) ?? []))
    }
  }

  if (!updates.size) return after
  return after.map((n) => updates.get(n.id) ?? n)
}

/**
 * React Flow uses the children's `expandParent` flag to prevent resizing a
 * parent below the extent of its children. That is what we want until a child
 * is moved/resized, but it makes it impossible to shrink a parent (and scale
 * its children accordingly). Since a node can only be resized while it is
 * selected, disable `expandParent` on every descendant of a selected node so
 * its resize handles are not clamped by its content. When the node is
 * deselected (e.g. a child is selected to be resized), the flag is restored.
 */
export function syncDescendantsExpandParent(nodes: C4Node[]): C4Node[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const selected = new Set(nodes.filter((n) => n.selected).map((n) => n.id))

  const hasSelectedAncestorCache = new Map<string, boolean>()
  const hasSelectedAncestor = (id: string): boolean => {
    const cached = hasSelectedAncestorCache.get(id)
    if (cached !== undefined) return cached

    // Guards against a broken parent cycle while the value is being computed.
    hasSelectedAncestorCache.set(id, false)

    const parentId = byId.get(id)?.parentId
    const result =
      parentId !== undefined &&
      (selected.has(parentId) || hasSelectedAncestor(parentId))
    hasSelectedAncestorCache.set(id, result)
    return result
  }

  let changed = false
  const updated = nodes.map((node) => {
    const expandParent = !hasSelectedAncestor(node.id)
    if ((node.expandParent ?? false) === expandParent) return node
    changed = true
    return { ...node, expandParent }
  })

  // Keep node identities stable when nothing changed, to avoid extra re-renders.
  return changed ? updated : nodes
}

export function childrenOfParent(nodes: C4Node[], parentId: string): C4Node[] {
  return nodes.filter((n) => n.parentId === parentId)
}

export function rootNodes(nodes: C4Node[]): C4Node[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return nodes.filter((n) => {
    if (!n.parentId) return true
    return !byId.has(n.parentId)
  })
}
