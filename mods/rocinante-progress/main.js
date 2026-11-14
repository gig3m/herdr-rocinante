// Progress bars for long jobs, in the status bar instead of a pane.
//
// Any terminal reports progress through its hc labels:
//   hc label $HC_TERMINAL_ID progress=42 progress.name=build progress.detail="1.2GiB · ETA 0:40"
//   progress=?   unknown size (an indeterminate bar)
//   progress=    clears it (so does the terminal ending)
//   progress.at=<epoch s>  optional heartbeat: a job silent for 30 s is hidden (its reporter died)
// A pv wrapper (`hpv` in the author's dotfiles) keeps these labels current.
// Click a job to jump to its terminal.

import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { terminals, panes, theme, run } from "herdr";

const BAR = 96;
const STALE_S = 30;

function jobs() {
  return terminals()
    .filter((t) => t.labels && t.labels.progress != null && t.labels.progress !== "")
    .filter((t) => {
      const at = Number(t.labels["progress.at"]);
      return !at || Date.now() / 1000 - at < STALE_S;
    })
    .map((t) => {
      const raw = String(t.labels.progress).replace("%", "").trim();
      const n = Number(raw);
      return {
        address: t.address,
        name: t.labels["progress.name"] || t.name || t.address,
        detail: t.labels["progress.detail"] || "",
        pct: raw !== "" && Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null,
      };
    });
}

export default class Progress extends View {
  init(_props, cx) {
    cx.timer.every(10000, (cx) => cx.notify()); // drop jobs whose heartbeat stopped
  }

  open(address) {
    // A terminal shown in a pane gets focus; one without (a background job) is peeked.
    if (panes().some((p) => p.terminal === address)) run("pane.focus", { terminal: address });
    else run("terminal.peek", { terminal: address });
  }

  bar(t, pct) {
    const track = div().w(BAR).h(5).flex_none().rounded(3).bg(t.border).overflow_hidden().relative();
    if (pct == null) {
      return track.child(div().absolute().top(0).h(5).w(28).rounded(3).bg(t.working)
        .loop("left", { from: 0, to: BAR - 28, period: 1400 }));
    }
    return track.child(div().h(5).rounded(3).bg(pct >= 100 ? t.done : t.accent)
      .w(Math.round((BAR * pct) / 100)).transition("width", 300));
  }

  render() {
    const t = theme();
    const list = jobs();
    const root = h_flex().id("progress").size_full().px(14).gap(10).items_center().justify_end()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted);
    if (!list.length) return root;
    const j = list[list.length - 1];
    return root.child(
      h_flex().id(`job-${j.address}`).gap(8).items_center().min_w(0).cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click(() => this.open(j.address))
        .child(div().flex_none().text_color(t.foreground).truncate().max_w(140).child(j.name))
        .child(this.bar(t, j.pct))
        .when(j.pct != null, (el) => el.child(div().flex_none().w(32).child(`${Math.round(j.pct)}%`)))
        .when(Boolean(j.detail), (el) => el.child(div().min_w(0).truncate().text_color(t.dim).child(j.detail)))
        .when(list.length > 1, (el) => el.child(div().flex_none().text_color(t.dim).child(`+${list.length - 1}`))));
  }
}
