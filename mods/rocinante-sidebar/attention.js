// Herdr isolates mods. Keep the packaged copies identical (test/attention.mjs).
const ACTION = /^\s*(?:\[\s*[.!]\s*\]\s*)?Action Required\s*(?:\|\s*|$)/i;
const codex = t => (t.app ?? t.report?.app ?? t.program?.key) === "codex";

export function needsInput(t) {
  return t.status === "blocked" || (codex(t) && ACTION.test(t.title ?? ""));
}

export function taskTitle(t) {
  return codex(t) ? t.title?.replace(ACTION, "") : t.title;
}

// Map waiting terminals to their closest pane. Background helpers aren't
// necessarily in agents(). A kept helper owns a pane and stops propagation.
export function waitingPanes(terms, panes) {
  const byAddress = new Map(terms.map(t => [t.address, t]));
  const attached = new Map(panes.filter(p => p.terminal).map(p => [p.terminal, p]));
  const waiting = new Map();
  for (const p of attached.values()) if (needsInput(p)) waiting.set(p.terminal, p);
  for (const t of terms) {
    if (t.state !== "live" || !needsInput(t)) continue;
    const seen = new Set();
    let owner = t;
    while (owner && !attached.has(owner.address) && !seen.has(owner.address)) {
      seen.add(owner.address);
      owner = byAddress.get(owner.parent);
    }
    if (owner && attached.has(owner.address)) waiting.set(t.address, attached.get(owner.address));
  }
  return waiting;
}
