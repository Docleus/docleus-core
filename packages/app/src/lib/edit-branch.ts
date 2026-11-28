import { MAIN_BRANCH } from "@docleus/sdk";

/** Decides which branch the writes of one space visit go to. */
export interface EditBranchWriter {
  /**
   * Runs `action` with the branch the write goes to. While the view shows
   * `main`, the edit branch is resolved first: once per visit, shared by
   * concurrent writes. When a resolver chose a branch, the view switches to
   * it after the write. When a resolver throws, `action` does not run and
   * the error is rethrown; the next write asks again.
   */
  write<T>(
    entryId: string | undefined,
    action: (branch: string) => Promise<T>,
  ): Promise<T>;
}

/** Coordinates branch resolution and navigation for the current space. */
export interface EditBranchGate extends EditBranchWriter {
  /** Captures a page binding so queued writes retain their branch and only the active binding navigates. */
  bind(branch: string): EditBranchWriter;
  /** Tells the gate the branch the view now shows. */
  setShown(branch: string): void;
  /** Drops a resolution that stayed on `main`, so the next write asks again. */
  forget(): void;
}

export function createEditBranchGate(options: {
  readonly branch: string;
  resolve(entryId: string | undefined): Promise<string | undefined>;
  switchTo(branch: string): void;
}): EditBranchGate {
  interface Visit {
    shown: string;
    target: string;
    pending?: Promise<string>;
    isSettledOnMain: boolean;
  }
  let current: Visit = {
    shown: options.branch,
    target: options.branch,
    isSettledOnMain: false,
  };
  let activeWriter: EditBranchWriter | undefined;

  async function targetFor(
    visit: Visit,
    entryId: string | undefined,
  ): Promise<string> {
    if (visit.target !== MAIN_BRANCH) return visit.target;
    const resolution = (visit.pending ??= options
      .resolve(entryId)
      .then((chosen) => {
        if (chosen === undefined || chosen === MAIN_BRANCH) {
          if (resolution === visit.pending) visit.isSettledOnMain = true;
          return MAIN_BRANCH;
        }
        if (resolution === visit.pending) {
          visit.target = chosen;
          visit.pending = undefined;
        }
        return chosen;
      }));
    try {
      return await resolution;
    } catch (error) {
      if (visit.pending === resolution) visit.pending = undefined;
      throw error;
    }
  }

  async function write<T>(
    visit: Visit,
    writer: EditBranchWriter | undefined,
    entryId: string | undefined,
    action: (branch: string) => Promise<T>,
  ): Promise<T> {
    const branch = await targetFor(visit, entryId);
    try {
      return await action(branch);
    } finally {
      if (
        visit === current &&
        branch === visit.target &&
        branch !== visit.shown &&
        writer === activeWriter
      ) {
        visit.shown = branch;
        options.switchTo(branch);
      }
    }
  }

  function setShown(branch: string): void {
    if (branch === current.target) current.shown = branch;
    else current = { shown: branch, target: branch, isSettledOnMain: false };
  }

  return {
    write: (entryId, action) => write(current, activeWriter, entryId, action),
    bind(branch) {
      setShown(branch);
      const visit = current;
      const writer: EditBranchWriter = {
        write: (entryId, action) => write(visit, writer, entryId, action),
      };
      activeWriter = writer;
      return writer;
    },
    setShown,
    forget() {
      if (!current.isSettledOnMain) return;
      current.pending = undefined;
      current.isSettledOnMain = false;
    },
  };
}
