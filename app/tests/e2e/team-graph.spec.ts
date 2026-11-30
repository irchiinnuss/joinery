// The Team tab's graph layout (src/lib/teamGraph.ts): pure TypeScript, no page.
// Lanes newest-first, forks into the parent's lane, merges out; sections in order.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { ago, edgePath, feedTime, layout, sections, toolsOf, type GraphCommit } from "../../src/lib/teamGraph";

const fixture = (name: string) =>
  JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "team", `${name}.json`), "utf8")) as { graph: GraphCommit[]; reviews: { branch: string }[] };

const c = (commit: string, parents: string[], where: GraphCommit["where"] = "base", branch = ""): GraphCommit => ({
  commit, parents, where, branch, title: commit, author: "A", email: "a@x", time: 0, refs: [], files: [], tools: [],
});

test.describe("team graph layout", () => {
  test("a straight history is one lane", () => {
    const l = layout([c("c", ["b"]), c("b", ["a"]), c("a", [])]);
    expect(l.lanes).toEqual([0, 0, 0]);
    expect(l.width).toBe(1);
    expect(l.edges.map((e) => [e.from, e.to, e.lane])).toEqual([[0, 1, 0], [1, 2, 0]]);
  });

  test("a branch forks into its parent's lane and a merge curves out", () => {
    // m merges f into the trunk; f and t both come from a.
    const rows = [c("m", ["t", "f"]), c("f", ["a"], "branch", "sam/buzz"), c("t", ["a"]), c("a", [])];
    const l = layout(rows);
    expect(l.lanes).toEqual([0, 1, 0, 0]);
    const merge = l.edges.find((e) => e.from === 0 && e.to === 1)!;
    expect([merge.fromLane, merge.lane, merge.toLane]).toEqual([0, 1, 1]);
    const fork = l.edges.find((e) => e.from === 1)!;
    expect([fork.fromLane, fork.lane, fork.toLane]).toEqual([1, 1, 0]);
    expect(l.width).toBe(2);
    // The path leaves the child's lane, runs down its own, and turns into the parent's.
    const d = edgePath(fork, (r) => r * 44 + 22, (lane) => 12 + lane * 16, 200);
    expect(d.startsWith("M28,66")).toBe(true);
    expect(d.endsWith("12,154")).toBe(true);
  });

  test("two tips waiting for one parent converge on the leftmost lane", () => {
    const rows = [c("x", ["a"], "incoming"), c("y", ["a"], "local"), c("a", [])];
    const l = layout(rows);
    expect(l.lanes).toEqual([0, 1, 0]);
    expect(l.edges.find((e) => e.from === 0)!.dashed).toBe(true);
    expect(l.edges.find((e) => e.from === 1)!.dashed).toBe(false);
  });

  test("a parent past the last row runs to the bottom; a parent above gets no edge", () => {
    const l = layout([c("b", ["gone"]), c("a", ["b"])]);
    expect(l.edges).toHaveLength(1);
    expect(l.edges[0].to).toBe(-1);
  });

  test("sections come in order and keep each branch together", () => {
    const data = fixture("diverged");
    const secs = sections(data.graph, { reviewed: [] });
    expect(secs.map((s) => s.id)).toEqual(["incoming", "local", "working", "base"]);
    expect(secs[0].count).toBe(3);
    expect(secs[1].count).toBe(2);
    const working = secs.find((s) => s.id === "working")!;
    expect(working.count).toBe(2);
    const order = working.rows.map((r) => r.branch);
    expect(order).toEqual([...order].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    expect(new Set(order).size).toBe(2);
    // The whole feed lays out with every edge pointing down.
    const rows = secs.flatMap((s) => s.rows);
    for (const e of layout(rows).edges) expect(e.to === -1 || e.to > e.from).toBe(true);
  });

  test("a branch shared for review is its own section, on the brass lane", () => {
    const data = fixture("review");
    const reviewed = data.reviews.map((r) => r.branch);
    const secs = sections(data.graph, { reviewed });
    expect(secs.map((s) => s.id)).toEqual(["review", "working", "base"]);
    const rows = secs.flatMap((s) => s.rows);
    const l = layout(rows, (r) => r.where === "branch" && reviewed.includes(r.branch));
    expect(l.edges.filter((e) => e.shared).length).toBe(3);
  });

  test("times, tools and presence words", () => {
    const now = 1796043840;
    expect(feedTime(now - 720, now)).toBe("12:52");
    expect(feedTime(now - 86400, now)).toBe("Yesterday");
    expect(feedTime(now - 3 * 86400, now)).toBe("3 days ago");
    expect(ago(now - 720, now)).toBe("12 min ago");
    expect(ago(now - 30, now)).toBe("just now");
    expect(toolsOf({ ...c("a", []), files: ["art/x.blend", "game/y.tscn", "game/z.tscn"] })).toEqual(["blender", "godot"]);
    expect(toolsOf({ ...c("a", []), tools: ["krita"], files: ["art/x.blend"] })).toEqual(["krita"]);
  });
});
