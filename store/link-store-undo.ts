'use client';

import { create } from 'zustand';

export const MAX_UNDO_HISTORY = 30;

export interface UndoCommandInput {
  label: string;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
}

export interface UndoCommand extends UndoCommandInput {
  id: string;
}

export interface ActiveUndoToast {
  id: string;
  label: string;
  kind: 'undoable' | 'undone' | 'redone';
}

export interface UndoStoreState {
  undoStack: UndoCommand[];
  redoStack: UndoCommand[];
  activeToast: ActiveUndoToast | null;
  isExecuting: boolean;
  canUndo: boolean;
  canRedo: boolean;

  pushCommand: (cmd: UndoCommandInput) => void;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  dismissToast: () => void;
  clearHistory: () => void;
}

let seq = 0;
let historyEpoch = 0;

function makeId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now()}-${seq}`;
}

export const useUndoStore = create<UndoStoreState>((set, get) => ({
  undoStack: [],
  redoStack: [],
  activeToast: null,
  isExecuting: false,
  canUndo: false,
  canRedo: false,

  pushCommand: (input) => {
    if (get().isExecuting) return;
    const cmd: UndoCommand = {
      id: makeId('undo'),
      ...input,
    };
    set((curr) => {
      const nextUndo = [...curr.undoStack, cmd].slice(-MAX_UNDO_HISTORY);
      return {
        undoStack: nextUndo,
        redoStack: [],
        canUndo: nextUndo.length > 0,
        canRedo: false,
        activeToast: {
          id: cmd.id,
          label: cmd.label,
          kind: 'undoable',
        },
      };
    });
  },

  undo: async () => {
    const state = get();
    if (state.isExecuting || state.undoStack.length === 0) return false;
    const cmd = state.undoStack[state.undoStack.length - 1];
    const remainingUndo = state.undoStack.slice(0, -1);
    const epoch = historyEpoch;

    set({
      isExecuting: true,
      undoStack: remainingUndo,
      canUndo: remainingUndo.length > 0,
    });

    try {
      const ok = await cmd.undo();
      if (epoch !== historyEpoch) return false;
      if (ok) {
        set((curr) => {
          const nextRedo = [...curr.redoStack, cmd].slice(-MAX_UNDO_HISTORY);
          return {
            redoStack: nextRedo,
            canRedo: nextRedo.length > 0,
            activeToast: {
              id: makeId('undone'),
              label: cmd.label,
              kind: 'undone',
            },
          };
        });
        return true;
      }
      // Restore command onto undo stack if execution reported false.
      set((curr) => {
        const restoredUndo = [...curr.undoStack, cmd].slice(-MAX_UNDO_HISTORY);
        return {
          undoStack: restoredUndo,
          canUndo: restoredUndo.length > 0,
        };
      });
      return false;
    } finally {
      if (epoch === historyEpoch) {
        set({ isExecuting: false });
      }
    }
  },

  redo: async () => {
    const state = get();
    if (state.isExecuting || state.redoStack.length === 0) return false;
    const cmd = state.redoStack[state.redoStack.length - 1];
    const remainingRedo = state.redoStack.slice(0, -1);
    const epoch = historyEpoch;

    set({
      isExecuting: true,
      redoStack: remainingRedo,
      canRedo: remainingRedo.length > 0,
    });

    try {
      const ok = await cmd.redo();
      if (epoch !== historyEpoch) return false;
      if (ok) {
        set((curr) => {
          const nextUndo = [...curr.undoStack, cmd].slice(-MAX_UNDO_HISTORY);
          return {
            undoStack: nextUndo,
            canUndo: nextUndo.length > 0,
            activeToast: {
              id: makeId('redone'),
              label: cmd.label,
              kind: 'redone',
            },
          };
        });
        return true;
      }
      set((curr) => {
        const restoredRedo = [...curr.redoStack, cmd].slice(-MAX_UNDO_HISTORY);
        return {
          redoStack: restoredRedo,
          canRedo: restoredRedo.length > 0,
        };
      });
      return false;
    } finally {
      if (epoch === historyEpoch) {
        set({ isExecuting: false });
      }
    }
  },

  dismissToast: () => set({ activeToast: null }),

  clearHistory: () => {
    historyEpoch += 1;
    set({
      undoStack: [],
      redoStack: [],
      activeToast: null,
      isExecuting: false,
      canUndo: false,
      canRedo: false,
    });
  },
}));
