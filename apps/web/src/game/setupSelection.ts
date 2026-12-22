import type { HexId, Piece, PieceId, SideId } from '@asl/engine';

/** Stack checkboxes share the tray's single pickup, including weapons carried in a stack. */
export function setupSelection(owner: SideId, placed: Record<PieceId, HexId>, picked: PieceId | null, pick: (id: PieceId | null) => void, assigned: Record<PieceId, PieceId>) {
  const selected = new Set(picked ? [picked] : []);
  for (const [sw, holder] of Object.entries(assigned)) if (holder === picked) selected.add(sw);
  return {
    selected,
    selectable: (p: Piece) => p.side === owner && !!placed[p.id],
    onToggle: (id: PieceId) => {
      if (placed[id]) pick(id === picked ? null : id);
    },
  };
}
