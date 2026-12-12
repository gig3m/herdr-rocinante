// The hit list: agents that need attention. Waiting on you first, then
// finished (staying until you explicitly Settle them, T3-style), then working.
// Pulls real task names from terminals().report.msg (so Antigravity & others
// show conversation titles instead of raw t19b IDs), adds git branch and a
// live 1-2 line terminalRows() context snippet, color-codes cards by state,
// and updates the window title for Hyprland/Omarchy.

import { needsInput, waitingPanes, taskTitle } from "./attention.js";
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, spaces, panes, terminals, machines, run, theme, setAgentOrder, layout, terminalRows, setWindowTitle, checking } from "herdr";

const ICONS = "mods/workspace-chrome";
const BRAILLE = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const RANK = { blocked: 3, done: 2, working: 1 };
const RAW_ADDR = /^(?:[^/\s]+\/)?t(?=[0-9a-z]*\d)[0-9a-z]+$/;
const RULE_ONLY = /^[\s─━═\-_┄┅┈┉·•*+|│┃┌┐└┘├┤┬┴┼╭╮╰╯]+$/;
const NOISE_LINE = /^(?:auto\s*·|>\s*$|❯\s*$|shift\+tab|ctrl\+|esc\s+to|press\s+enter)/i;
const STALE_BLOCKED_MS = 5 * 60000;
const STALE_WORKING_MS = 30 * 60000;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function isTelling(s, a, prog) {
  if (!s) return false;
  if (s === prog || s === a.address || RAW_ADDR.test(s)) return false;
  if (/^[~/]/.test(s) || s.includes("@")) return false;
  return true;
}

function work(a, tab, term) {
  const msg = clean(term?.report?.msg);
  const prog = a.program?.name;
  if (isTelling(msg, a, prog)) return msg;
  const title = clean(taskTitle(a));
  if (isTelling(title, a, prog)) return title;
  if (a.pane_name) return a.pane_name;
  if (tab?.named) return tab.name;
  return prog || tab?.name || a.address;
}

// Last 1-2 meaningful lines of an attached terminal view, for card context.
function terminalSnippet(address, maxLines = 2) {
  try {
    const probe = terminalRows(address, 0, 1);
    const total = probe?.total ?? 0;
    if (total <= 0) return null;
    const count = Math.min(24, total);
    const chunk = terminalRows(address, total - count, count);
    if (!chunk?.rows?.length) return null;
    const picked = [];
    for (let i = chunk.rows.length - 1; i >= 0 && picked.length < maxLines; i--) {
      const text = (chunk.rows[i].cells ?? []).map((c) => (c.text === "" ? " " : c.text)).join("").trim();
      if (!text || RULE_ONLY.test(text) || NOISE_LINE.test(text)) continue;
      picked.unshift(text);
    }
    return picked.length ? picked : [];
  } catch {}
  return null;
}

function loadJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {}
  return fallback;
}

export default class RocinanteAttention extends View {
  init(_props, cx) {
    this.lastTitle = undefined;
    this.waitSince = new Map();
    // T3-style Settle state: finished agents stay in Needs Attention until
    // explicitly settled, even after you glance at their pane (Herdr -> idle).
    this.unsettled = loadJson("unsettled", {}); // address -> stamp (since || seq)
    this.settled = loadJson("settled", {});     // address -> stamp settled
    if (checking()) return;
    cx.timer.every(30000, (cx) => cx.notify()); // durations
  }

  async close() {
    if (!checking()) setWindowTitle(null);
  }

  saveSettle() {
    if (checking()) return;
    localStorage.setItem("unsettled", JSON.stringify(this.unsettled));
    localStorage.setItem("settled", JSON.stringify(this.settled));
  }

  settle(address, stamp) {
    delete this.unsettled[address];
    this.settled[address] = stamp;
    this.saveSettle();
  }

  // Reconcile Herdr's live agent states with our explicit-Settle maps.
  // Only prune addresses on machines whose layout is "ready" so remote
  // agents aren't wiped while their machine is loading or disconnected.
  reconcile(allAgents) {
    let changed = false;
    const live = new Set(allAgents.map((a) => a.address));
    const readyMachines = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name ?? "local"));
    const canPrune = (addr) => readyMachines.has(addr.includes("/") ? addr.split("/")[0] : "local");
    for (const addr of Object.keys(this.unsettled)) {
      if (!live.has(addr) && canPrune(addr)) { delete this.unsettled[addr]; changed = true; }
    }
    for (const addr of Object.keys(this.settled)) {
      if (!live.has(addr) && canPrune(addr)) { delete this.settled[addr]; changed = true; }
    }
    for (const a of allAgents) {
      const stamp = a.since ?? a.seq;
      if (a.status === "working" || a.status === "blocked") {
        // New activity clears any prior settled/unsettled done state.
        if (a.address in this.unsettled) { delete this.unsettled[a.address]; changed = true; }
        if (a.address in this.settled) { delete this.settled[a.address]; changed = true; }
      } else if (a.status === "done") {
        if (this.settled[a.address] !== stamp && this.unsettled[a.address] !== stamp) {
          this.unsettled[a.address] = stamp;
          changed = true;
        }
      }
    }
    if (changed) this.saveSettle();
  }

  syncTitle(list, activeSpace) {
    if (checking()) return;
    const blocked = list.filter((x) => x.effStatus === "blocked").length;
    const done = list.filter((x) => x.effStatus === "done").length;
    const working = list.filter((x) => x.effStatus === "working").length;
    const parts = [
      blocked ? `${blocked}!` : "",
      done ? `${done}✓` : "",
      working ? `${working}⚙` : "",
    ].filter(Boolean);
    const base = activeSpace ? `Herdr — ${activeSpace.name}` : "Herdr";
    const next = parts.length ? `[${parts.join(" · ")}] ${base}` : null;
    if (next !== this.lastTitle) {
      this.lastTitle = next;
      setWindowTitle(next);
    }
  }

  status(t, s) {
    if (s === "working") return div().w(12).flex_none().text_size(13).text_color(t.working).frames(BRAILLE, 80);
    if (s === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    return div().size(7).mx(2).flex_none().rounded(4).bg(t.done);
  }

  quickKey(t, id, label, tip, terminal, keys) {
    return div()
      .id(id)
      .px(5).h(18).flex_none().flex().items_center().justify_center().rounded(4)
      .bg(t.raised).text_size(10.5).font_semibold().text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run("terminal.send_key", { terminal, keys });
      })
      .child(label);
  }

  settleBtn(t, a, stamp) {
    return div()
      .id(`stl-${a.address}`)
      .size(18).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(t.muted)
      .hover((s) => s.bg(t.done + "2e").text_color(t.done))
      .tooltip("Settle (archive until new activity)")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.settle(a.address, stamp);
        cx.notify();
      })
      .child(svg(`${ICONS}/check.svg`).size(12));
  }

  render() {
    const t = theme();
    const sp = spaces();
    const activeSpace = sp.find((s) => s.active);
    const tabs = new Map(sp.flatMap((s) => s.tabs.map((tab) => [tab.id, { tab, space: s }])));
    const paneById = new Map(panes().map((p) => [p.pane, p]));
    const termByAddr = new Map(terminals().map((x) => [x.address, x]));
    const waits = waitingPanes([...termByAddr.values()], [...paneById.values()]);
    const allAgents = agents().map(a => ({ ...a }));
    const listed = new Set(allAgents.map(a => a.address));
    for (const [address, owner] of waits) {
      if (listed.has(address)) continue;
      const term = termByAddr.get(address);
      if (!term) continue;
      allAgents.push({
        address, tab: owner.tab, title: term.name || term.title, program: term.program,
        status: "blocked", seq: 0, helper: address !== owner.terminal,
      });
    }
    // A title-only transition has no status timestamp. Time it from observation.
    const active = new Set();
    for (const a of allAgents) {
      if (!waits.has(a.address) && !needsInput(a)) continue;
      active.add(a.address);
      if (!this.waitSince.has(a.address)) this.waitSince.set(a.address,
        (a.status === "blocked" && a.since) || Date.now());
      a.status = "blocked";
      a.since = this.waitSince.get(a.address);
    }
    for (const addr of this.waitSince.keys()) if (!active.has(addr)) this.waitSince.delete(addr);
    this.reconcile(allAgents);

    const list = allAgents
      .map((a) => {
        const stamp = a.since ?? a.seq;
        const effStatus = a.status === "idle" && a.address in this.unsettled
          ? "done"
          : a.status === "done" && this.settled[a.address] === stamp
            ? "idle"
            : a.status;
        return { a, effStatus };
      })
      .filter((x) => RANK[x.effStatus])
      .sort((x, y) => RANK[y.effStatus] - RANK[x.effStatus] || y.a.seq - x.a.seq);

    setAgentOrder(list.map((x) => x.a.address));
    this.syncTitle(list, activeSpace);
    const now = Date.now();
    const urgent = list.filter((x) => x.effStatus !== "working").length;

    if (narrow()) {
      return v_flex().size_full().min_h(0).bg(t.chrome).py(6).gap(2).items_center().overflow_y_scrollbar()
        .when(!list.length, (el) => el.child(svg(`${ICONS}/circle-check.svg`).size(16).mt(6).text_color(t.dim)))
        .children(list.map(({ a, effStatus }) => h_flex().id(`hit-${a.address}`).h(28).w_full().justify_center().items_center().rounded(7)
          .hover((x) => x.bg(t.hover)).on_click(() => run(a.helper ? "terminal.peek" : "agent.focus", { terminal: a.address }))
          .child(effStatus === "blocked"
            ? div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!")
            : this.status(t, effStatus))));
    }

    const head = h_flex().h(32).px(16).gap(8).items_center().flex_none().text_size(11).font_semibold().text_color(t.dim)
      .child(div().flex_1().child("NEEDS ATTENTION"))
      .when(list.length > 0, (el) => el.child(div().flex_none().px(6).h(17).rounded(5).flex().items_center()
        .bg(urgent ? t.blocked + "26" : t.hover).text_color(urgent ? t.blocked : t.muted)
        .child(String(list.length))));

    if (!list.length) {
      return v_flex().size_full().min_h(0).bg(t.chrome).child(head)
        .child(v_flex().flex_1().items_center().justify_center().gap(6).pb(16).text_color(t.dim)
          .child(svg(`${ICONS}/circle-check.svg`).size(20))
          .child(div().text_size(12.5).child("All caught up")));
    }

    const rows = list.map(({ a, effStatus }) => {
      const where = tabs.get(a.tab);
      const pane = paneById.get(a.pane);
      const term = termByAddr.get(a.address);
      const since = a.since ?? (effStatus === "working" ? where?.tab.working_since : null);
      const ageMs = since ? Math.max(0, now - since) : 0;
      const stale = (effStatus === "blocked" && ageMs >= STALE_BLOCKED_MS)
        || (effStatus === "working" && ageMs >= STALE_WORKING_MS);
      const meta = [where?.space.machine, where?.space.name ?? a.space_name, pane?.branch].filter(Boolean).join(" · ");
      const snippet = effStatus !== "working" ? terminalSnippet(a.address, 2) : null;
      const attached = snippet !== null;
      const snippetText = snippet?.length ? snippet.join("  ") : null;
      const bar = a.focused ? t.accent : effStatus === "blocked" ? t.blocked : null;
      const fill = a.focused ? t.accent + "22" : effStatus === "blocked" ? t.blocked + "1a" : null;
      const stamp = a.since ?? a.seq;

      return h_flex()
        .id(`hit-${a.address}`)
        .relative().flex_none().rounded(8).overflow_hidden()
        .when(Boolean(fill), (el) => el.bg(fill))
        .when(!a.focused, (el) => el.hover((x) => x.bg(t.hover)))
        .on_click(() => run(a.helper ? "terminal.peek" : "agent.focus", { terminal: a.address }))
        .when(Boolean(bar), (el) => el.child(div().absolute().left(0).top(5).bottom(5).w(3).rounded_r(2).bg(bar)))
        .child(v_flex().flex_1().min_w(0).px(8).py(6).gap(3)
          .child(h_flex().gap(8).items_center()
            .child(icon(a.program, 15, effStatus === "working" ? t.muted : t.foreground) ?? div().size(15))
            .child(div().flex_1().min_w(0).truncate().text_size(12.8)
              .when(effStatus !== "working", (el) => el.font_medium().text_color(t.foreground))
              .when(effStatus === "working", (el) => el.text_color(t.muted))
              .child(work(a, where?.tab, term)))
            .when(Boolean(since), (el) => el.child(div().flex_none().text_size(11)
              .text_color(stale ? t.blocked : t.dim)
              .when(stale, (x) => x.font_semibold())
              .child(duration(ageMs))))
            .when(effStatus === "done", (el) => el.child(this.settleBtn(t, a, stamp)))
            .child(this.status(t, effStatus)))
          .child(div().pl(23).truncate().text_size(11).text_color(t.dim).child(meta))
          .when(effStatus === "blocked", (el) => el.child(h_flex().pl(23).gap(5).items_center()
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted)
              .when(Boolean(snippetText), (p) => p.tooltip(snippet.join("\n")))
              .child(snippetText ?? "Waiting for input"))
            .when(attached, (row) => row
              .child(this.quickKey(t, `qk-ent-${a.address}`, "↵", "Send Enter to this agent", a.address, "enter"))
              .child(this.quickKey(t, `qk-esc-${a.address}`, "Esc", "Send Escape to this agent", a.address, "escape")))))
          .when(effStatus === "done" && Boolean(snippetText), (el) => el.child(div()
            .pl(23).truncate().text_size(11).text_color(t.muted)
            .tooltip(snippet.join("\n"))
            .child(snippetText))));
    });

    return v_flex().size_full().min_h(0).bg(t.chrome)
      .child(head)
      .child(v_flex().flex_1().min_h(0).px(8).pb(10).gap(4).overflow_y_scrollbar().children(rows));
  }
}
