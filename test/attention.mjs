import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { needsInput, taskTitle, waitingPanes } from "../mods/rocinante-attention/attention.js";

// Herdr forbids imports across mod directories.
const source = mod => readFileSync(new URL(`../mods/rocinante-${mod}/attention.js`, import.meta.url), "utf8");
for (const mod of ["sidebar", "tabs", "pane"]) assert.equal(source(mod), source("attention"), mod);

const title = "[ . ] Action Required | Review | repo";
const pane = { terminal: "t1", tab: "a", app: "codex", status: "working", title };
for (const status of ["working", "done", "idle", null]) assert.ok(needsInput({ ...pane, status }));
assert.equal(taskTitle(pane), "Review | repo");
assert.ok(needsInput({ ...pane, title: "[ ! ] Action Required" }));
assert.ok(needsInput({ status: "blocked" }));
assert.ok(needsInput({ program: { key: "codex" }, title: "Action Required | X" }));
for (const other of ["Action Required later", "Review Action Required | repo", "", null]) {
  assert.ok(!needsInput({ ...pane, title: other }));
}
assert.ok(!needsInput({ ...pane, app: "claude-code" }));
assert.equal(taskTitle({ ...pane, app: "claude-code" }), title);

const main = { address: "t1", state: "live", report: { app: "codex" }, title };
const remote = { ...pane, terminal: "box/t1", tab: "b", title: "working" };
const parent = { ...main, address: remote.terminal, title: "working" };
const child = { ...main, address: "box/t2", parent: parent.address };
const nested = { ...child, address: "box/t3", parent: child.address, status: "blocked", title: "" };
const terms = [main, parent, child, nested];
const panes = [pane, remote];
assert.deepEqual([...waitingPanes(terms, panes)], [["t1", pane], ["box/t2", remote], ["box/t3", remote]]);
const kept = { ...pane, terminal: child.address, tab: "c" };
assert.equal(waitingPanes(terms, [...panes, kept]).get(nested.address), kept);
main.title = pane.title = child.title = "⠸ Reviewing | repo";
nested.state = "finished";
assert.equal(waitingPanes(terms, panes).size, 0);
assert.equal(waitingPanes([{ ...child, title, parent: child.address }], panes).size, 0);
console.log("PASS Codex titles, native blocks, remote helpers, kept panes, recovery and packaged copies");
