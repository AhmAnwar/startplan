/**
 * Pure WBS Sibling Reordering Helper (Primavera P6 Move Up / Move Down).
 * Zero React/Dexie/DOM imports.
 */

import type { WBSNode } from '@/types/domain';

function getSortedSiblings(wbsNodes: WBSNode[], parentId: string | null): WBSNode[] {
  return wbsNodes
    .filter((w) => w.parentId === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Returns whether a WBS node can move up or down among its siblings sharing the same parentId.
 */
export function canMoveWbsNode(
  wbsNodes: WBSNode[],
  wbsId: string,
  direction: 'up' | 'down',
): boolean {
  const target = wbsNodes.find((w) => w.id === wbsId);
  if (!target) return false;
  const siblings = getSortedSiblings(wbsNodes, target.parentId);
  const idx = siblings.findIndex((w) => w.id === wbsId);
  if (idx === -1) return false;
  return direction === 'up' ? idx > 0 : idx < siblings.length - 1;
}

/**
 * Swaps a WBS node with its adjacent sibling sharing the same parentId,
 * preserving each node's entire child subtree intact, and normalizes
 * consecutive sortOrder values (10, 20, 30, ...) across that sibling group.
 */
export function moveWbsNodeInList(
  wbsNodes: WBSNode[],
  wbsId: string,
  direction: 'up' | 'down',
): {
  changed: boolean;
  nextNodes: WBSNode[];
  updatedNodes: WBSNode[];
} {
  const target = wbsNodes.find((w) => w.id === wbsId);
  if (!target) {
    return { changed: false, nextNodes: wbsNodes, updatedNodes: [] };
  }

  const siblings = getSortedSiblings(wbsNodes, target.parentId);
  const idx = siblings.findIndex((w) => w.id === wbsId);
  if (idx === -1) {
    return { changed: false, nextNodes: wbsNodes, updatedNodes: [] };
  }

  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= siblings.length) {
    return { changed: false, nextNodes: wbsNodes, updatedNodes: [] };
  }

  const reordered = [...siblings];
  const currentItem = reordered[idx]!;
  const adjacentItem = reordered[swapIdx]!;
  reordered[idx] = adjacentItem;
  reordered[swapIdx] = currentItem;

  const updatedById = new Map<string, WBSNode>();
  reordered.forEach((node, i) => {
    const normalizedOrder = (i + 1) * 10;
    if (node.sortOrder !== normalizedOrder) {
      updatedById.set(node.id, { ...node, sortOrder: normalizedOrder });
    }
  });

  if (updatedById.size === 0) {
    return { changed: false, nextNodes: wbsNodes, updatedNodes: [] };
  }

  const nextNodes = wbsNodes.map((w) => updatedById.get(w.id) ?? w);
  const updatedNodes = Array.from(updatedById.values());
  return { changed: true, nextNodes, updatedNodes };
}
