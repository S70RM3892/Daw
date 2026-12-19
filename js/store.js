// Holds the project plus non-undoable UI state. Undo/redo is snapshot based:
// mutate `project` freely, call touch() for live feedback and commit() once the edit is final.
export class Store {
  constructor(project, ui = {}) {
    this.project = project;
    this.snapshot = JSON.stringify(project);
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = new Set();
    this.ui = { selTrack: project.tracks[0]?.id ?? null, selClip: null, selNotes: new Set(), ppb: 24, prPpb: 96, snap: 0.25, ...ui };
  }

  on(fn) {
    this.listeners.add(fn);
  }

  emit(kind) {
    for (const fn of this.listeners) fn(kind);
  }

  /** Live (uncommitted) change, e.g. while dragging. */
  touch() {
    this.emit('touch');
  }

  /** Selection / zoom changed. */
  uiChanged() {
    this.emit('ui');
  }

  commit() {
    const next = JSON.stringify(this.project);
    if (next !== this.snapshot) {
      this.undoStack.push(this.snapshot);
      if (this.undoStack.length > 200) this.undoStack.shift();
      this.redoStack.length = 0;
      this.snapshot = next;
    }
    this.emit('commit');
  }

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(this.snapshot);
    this.restore(this.undoStack.pop());
  }

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.snapshot);
    this.restore(this.redoStack.pop());
  }

  restore(snapshot) {
    this.snapshot = snapshot;
    this.project = JSON.parse(snapshot);
    this.ui.selNotes.clear();
    this.emit('commit');
  }

  /** Replace the whole project (new / open). Clears history. */
  load(project) {
    this.project = project;
    this.snapshot = JSON.stringify(project);
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.ui.selTrack = project.tracks[0]?.id ?? null;
    this.ui.selClip = null;
    this.ui.selNotes.clear();
    this.emit('commit');
  }

  track(id) {
    return this.project.tracks.find((t) => t.id === id) || null;
  }

  findClip(id) {
    if (!id) return null;
    for (const track of this.project.tracks) {
      const clip = track.clips.find((c) => c.id === id);
      if (clip) return { track, clip };
    }
    return null;
  }
}
