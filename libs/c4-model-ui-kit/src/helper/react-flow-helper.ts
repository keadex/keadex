import { Edge as EdgeType, Node as NodeType, XYPosition } from '@xyflow/react'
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

export function getAbsolutePosition(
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
