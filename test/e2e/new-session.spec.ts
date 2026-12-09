import { spawn, type ChildProcess } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { canvasReady, launchApp, newSessionOn } from "./helpers";
import { closeHeaderMenu, headerAction } from "./session-header";
import { catScript } from "../harness-node";
import { ms } from "../time-scale";

// Sessions started from worfy (ticket 18), against the built app on the fake agent: "New session"
// makes a new live Node and two of them answer side by side; "New Orchestrator Session" sends the
// Orchestrator's Session to the history; the history offers Resume only for a finished Session
// whose folder still exists, and a resumed Session goes on under its own id (the fake agent answers
// with the session id and cwd it was started with, as Claude Code does) in the cwd its transcript
// records. A temporary WORFY_CLAUDE_HOME stands in for ~/.claude; the test writes there what
// Claude Code would, and checks at the end that worfy wrote nothing.

const removeDir = (dir: string): Promise<void> =>
  rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

const PROJECT = "alpha-0000000a";
const FINISHED = "f0000000-0000-4000-8000-0000000000f1";
const RUNNING = "f0000000-0000-4000-8000-0000000000f2";
const IN_WORKTREE = "f0000000-0000-4000-8000-0000000000f3";
const GONE = "f0000000-0000-4000-8000-0000000000f4";

/** The DOM the page has; the e2e tests are typed without the DOM library. */
type PageDom = {
  getComputedStyle(element: unknown): { transform: string };
  DOMMatrixReadOnly: new (transform: string) => {
    a: number;
    e: number;
    f: number;
  };
  document: {
    elementFromPoint(
      x: number,
      y: number,
    ): { classList: { contains(name: string): boolean } } | null;
  };
};

type Bridge = {
  invoke(
    channel: string,
    input?: unknown,
  ): Promise<{ ok: boolean; value?: unknown; error?: string }>;
};
type SavedNode = {
  id: string;
  kind: string;
  x: number;
  y: number;
  w: number;
  h: number;
  data: { sessionId?: string | null; origin?: string };
};

let scratch: string;
let dataDir: string;
let claudeHome: string;
let projectPath: string;
const processes: ChildProcess[] = [];

/** The folder Claude Code keeps a cwd's transcripts in (src/main/claude-home/registry.ts, projectDirName). */
const transcriptDir = (cwd: string): string =>
  join(
    claudeHome,
    "projects",
    cwd.normalize("NFC").replace(/[^a-zA-Z0-9]/g, "-"),
  );

/** A transcript as Claude Code writes it: a prompt and an answer, started in `cwd` from `entrypoint`. */
function transcript(
  sessionId: string,
  cwd: string,
  title: string,
  entrypoint = "cli",
): void {
  const record = (extra: Record<string, unknown>) =>
    JSON.stringify({
      isSidechain: false,
      timestamp: "2026-10-05T10:00:00.000Z",
      cwd,
      sessionId,
      entrypoint,
      gitBranch: "main",
      ...extra,
    });
  const dir = transcriptDir(cwd);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${sessionId}.jsonl`),
    `${record({ type: "user", uuid: `${sessionId}-u`, message: { role: "user", content: title } })}\n` +
      `${record({ type: "assistant", uuid: `${sessionId}-a`, message: { id: `msg_${sessionId}`, model: "claude-opus-5-5", role: "assistant", content: [{ type: "text", text: "Done." }] } })}\n`,
  );
}

/** A process that stands for a running Claude Code: the registry checks that its pid runs. */
function claudeProcess(): ChildProcess {
  const child = spawn("sleep", ["600"], { stdio: "ignore" });
  processes.push(child);
  return child;
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  child.kill("SIGTERM");
  await exited;
}

/** Every folder and file under `root` (the Claude home by default), each file with its size and modification time. */
function snapshot(root: string = claudeHome): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        out[relative(root, path)] = "dir";
        walk(path);
      } else {
        const stats = statSync(path);
        out[relative(root, path)] = `${stats.size}:${stats.mtimeMs}`;
      }
    }
  };
  walk(root);
  return out;
}

async function nodes(window: Page): Promise<SavedNode[]> {
  return window.evaluate(async (projectId) => {
    const bridge = (globalThis as unknown as { worfy: Bridge }).worfy;
    const result = await bridge.invoke("layout.get", { projectId });
    return (
      (result.value as { layout: { nodes: SavedNode[] } } | undefined)?.layout
        .nodes ?? []
    );
  }, PROJECT);
}

/** The Canvas viewport as React Flow draws it: the translation in pixels and the zoom. */
async function viewport(
  window: Page,
): Promise<{ x: number; y: number; zoom: number }> {
  return window.locator(".react-flow__viewport").evaluate((element) => {
    const dom = globalThis as unknown as PageDom;
    const matrix = new dom.DOMMatrixReadOnly(
      dom.getComputedStyle(element).transform,
    );
    return { x: matrix.e, y: matrix.f, zoom: matrix.a };
  });
}

/**
 * Pans the Canvas with the mouse wheel until the Node is in the middle of the pane, on both axes,
 * whatever the size of the screen. The Canvas draws only the Nodes on screen, so the steering comes
 * from the Node's saved place and the viewport, not from the Node's element. It starts once the
 * viewport has stopped moving, so a centering that "New session" asked for cannot undo it.
 */
async function panTo(window: Page, nodeId: string): Promise<void> {
  const pane = await window.locator(".react-flow__pane").boundingBox();
  if (!pane) throw new Error("no Canvas pane");
  await canvasReady({ window });
  const node = (await nodes(window)).find((each) => each.id === nodeId);
  if (!node) throw new Error(`no Node ${nodeId}`);
  const clamp = (value: number): number => Math.max(-600, Math.min(600, value));
  for (let step = 0; step < 60; step += 1) {
    const { x, y, zoom } = await viewport(window);
    const dx =
      pane.x + x + (node.x + node.w / 2) * zoom - (pane.x + pane.width / 2);
    const dy =
      pane.y + y + (node.y + node.h / 2) * zoom - (pane.y + pane.height / 2);
    if (Math.abs(dx) < 16 && Math.abs(dy) < 16) return;
    // Over empty Canvas only: a Node's own scrolling text would take the wheel.
    const free = await window.evaluate((box) => {
      const { document } = globalThis as unknown as PageDom;
      for (let fy = box.y + 12; fy < box.y + box.height - 12; fy += 24) {
        for (let fx = box.x + 12; fx < box.x + box.width - 12; fx += 24) {
          if (
            document
              .elementFromPoint(fx, fy)
              ?.classList.contains("react-flow__pane") === true
          )
            return { x: fx, y: fy };
        }
      }
      return null;
    }, pane);
    if (!free) throw new Error("no empty Canvas under the mouse");
    await window.mouse.move(free.x, free.y);
    await window.mouse.wheel(clamp(dx), clamp(dy));
    const before = JSON.stringify({ x, y, zoom });
    // This checks that the wheel moved the viewport, not how fast, so the default expect timeout
    // applies, as to every other wait here; a fixed 2 s was a speed limit nobody asked for.
    await expect
      .poll(async () => JSON.stringify(await viewport(window)))
      .not.toBe(before);
  }
  throw new Error(`the Canvas did not reach ${nodeId}`);
}

const orchestratorSessionId = async (
  window: Page,
): Promise<string | null | undefined> =>
  (await nodes(window)).find((node) => node.kind === "orchestrator")?.data
    .sessionId;

/** Sends a message to the Orchestrator's live Session through the bridge, as its Session view does. */
async function messageOrchestrator(window: Page, text: string): Promise<void> {
  await window.evaluate(
    async ({ projectId, message }) => {
      const bridge = (globalThis as unknown as { worfy: Bridge }).worfy;
      const view = (await bridge.invoke("orchestrator.open", { projectId }))
        .value as { sessionId: string };
      const sent = await bridge.invoke("agent.send", {
        sessionId: view.sessionId,
        text: message,
      });
      if (!sent.ok) throw new Error(sent.error);
    },
    { projectId: PROJECT, message: text },
  );
}

test.beforeEach(() => {
  scratch = realpathSync.native(
    mkdtempSync(join(tmpdir(), "worfy-e2e-new-session-")),
  );
  dataDir = join(scratch, "data");
  claudeHome = join(scratch, "claude-home");
  projectPath = join(scratch, "alpha");
  mkdirSync(join(claudeHome, "sessions"), { recursive: true });
  mkdirSync(projectPath);
  mkdirSync(join(dataDir, PROJECT), { recursive: true });
  writeFileSync(
    join(dataDir, "projects.json"),
    JSON.stringify({
      projects: [{ id: PROJECT, name: "alpha", path: projectPath }],
      activeId: PROJECT,
    }),
  );
});

test.afterEach(async () => {
  await Promise.all(processes.splice(0).map(stop));
  await removeDir(scratch);
});

test("New session, New Orchestrator Session, the history and Resume", async () => {
  const worktree = join(projectPath, ".claude", "worktrees", "07");
  mkdirSync(worktree, { recursive: true });
  // What Claude Code left before worfy starts: a finished terminal Session, one still running, one
  // started in a worktree, and one whose worktree was removed since.
  transcript(FINISHED, projectPath, "Fix the flaky test");
  transcript(RUNNING, projectPath, "Still at it");
  transcript(IN_WORKTREE, worktree, "Ship ticket 07");
  transcript(
    GONE,
    join(projectPath, ".claude", "worktrees", "09"),
    "Ship ticket 09",
  );
  const running = claudeProcess();
  writeFileSync(
    join(claudeHome, "sessions", `${running.pid}.json`),
    JSON.stringify({
      pid: running.pid,
      sessionId: RUNNING,
      cwd: projectPath,
      kind: "interactive",
      entrypoint: "cli",
      status: "busy",
      version: "2.1.289",
    }),
  );
  const expected = snapshot();
  const expectedProject = snapshot(projectPath);

  const launched = await launchApp({
    env: {
      WORFY_DATA_DIR: dataDir,
      WORFY_CLAUDE_HOME: claudeHome,
      WORFY_AGENT_SCRIPT: "turn",
    },
  });
  try {
    const { window } = launched;
    await canvasReady(launched, { size: { width: 1400, height: 900 } });
    await expect(window.getByTestId("orchestrator-node")).toBeVisible();
    const live = window.locator(
      '[data-testid="session-node"][data-live="true"]',
    );

    // ── New session, twice: two live Nodes, two Sessions answering side by side.
    await newSessionOn(window);
    await expect(live).toHaveCount(1);
    await newSessionOn(window);
    await expect(live).toHaveCount(2);
    const [first, second] = [live.nth(0), live.nth(1)];
    await expect(first.getByTestId("session-node-title")).toHaveText(
      "New session",
    );
    await expect(first.getByTestId("session-node-source")).toHaveText(
      `worfy · ${projectPath}`,
    );
    await expect(first.getByTestId("session-node-status")).toHaveText("idle");
    await expect(second.getByTestId("session-node-status")).toHaveText("idle");
    await first.getByTestId("session-node-input").fill("first");
    await first.getByTestId("session-node-input").press("Enter");
    await second.getByTestId("session-node-input").fill("second");
    await second.getByTestId("session-node-input").press("Enter");
    await expect(first.getByTestId("session-node-answer")).toHaveText(
      "Hello from the fake agent",
    );
    await expect(second.getByTestId("session-node-answer")).toHaveText(
      "Hello from the fake agent",
    );
    await expect(first.getByTestId("session-node-status")).toHaveText("idle");
    await expect(second.getByTestId("session-node-status")).toHaveText("idle");
    const ids = [
      await first.getAttribute("data-session-id"),
      await second.getAttribute("data-session-id"),
    ];
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[0]).not.toBe(ids[1]);
    // The Layout keeps identifiers only (ADR-0010): the Vendor, the session id and the account it ran under (ADR-0125).
    // (The running terminal Session has its read-only Node of ticket 14 next to them.)
    const saved = (await nodes(window))
      .filter((node) => node.kind === "session" && node.data.origin === "worfy")
      .map((node) => node.data);
    expect(
      saved.sort((a, b) =>
        String(a.sessionId).localeCompare(String(b.sessionId)),
      ),
    ).toEqual(
      ids
        .map((sessionId) => ({
          origin: "worfy",
          vendor: "claude",
          sessionId,
          account: "claude-first",
        }))
        .sort((a, b) => String(a.sessionId).localeCompare(String(b.sessionId))),
    );
    await window.screenshot({
      path: test.info().outputPath("new-sessions.png"),
    });

    // Close: the Session ends, the Node stays and offers Resume. The Canvas is centered on the
    // second Node: on a smaller screen (CI) the first one's header is under the toolbar.
    await first.getByTestId("session-node-close").dispatchEvent("click");
    await expect(first.getByTestId("session-node-status")).toHaveText(
      "finished",
    );
    await expect(first.getByTestId("session-node-resume")).toBeVisible();

    // ── New Orchestrator Session: its Session goes to the history, a new one takes its place.
    // The Canvas may be centered on the last new Session, the Orchestrator off screen on either axis.
    const orchestrator = (await nodes(window)).find(
      (node) => node.kind === "orchestrator",
    );
    if (!orchestrator) throw new Error("no Orchestrator Node");
    await panTo(window, orchestrator.id);
    await expect(
      window.getByTestId("orchestrator-new-conversation"),
    ).toBeInViewport();
    await messageOrchestrator(window, "hello");
    await expect
      .poll(() => orchestratorSessionId(window), { timeout: ms(10_000) })
      .toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    await expect(window.getByTestId("orchestrator-state")).toHaveText("idle");
    const oldOrchestrator = (await orchestratorSessionId(window)) ?? "";
    // Claude Code wrote the transcript of that Session (the fake agent writes none).
    expect(snapshot()).toEqual(expected);
    transcript(oldOrchestrator, projectPath, "hello", "sdk-ts");
    const written = join(
      transcriptDir(projectPath),
      `${oldOrchestrator}.jsonl`,
    );
    expected[relative(claudeHome, written)] =
      `${statSync(written).size}:${statSync(written).mtimeMs}`;
    await window.getByTestId("orchestrator-new-conversation").click();
    await expect.poll(() => orchestratorSessionId(window)).toBeNull();
    await expect(window.getByTestId("orchestrator-state")).toHaveText("idle");
    await messageOrchestrator(window, "again");
    await expect
      .poll(() => orchestratorSessionId(window), { timeout: ms(10_000) })
      .toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(await orchestratorSessionId(window)).not.toBe(oldOrchestrator);

    // ── The history: every Session of the Project, with Resume where the rule allows it.
    await window.getByTestId("sidebar-history").click();
    const popover = window.getByTestId("history-popover");
    await expect(popover).toBeVisible();
    const row = (sessionId: string) =>
      popover.locator(
        `[data-testid="history-session"][data-session-id="${sessionId}"]`,
      );
    await expect(row(oldOrchestrator)).toBeVisible();
    await expect(row(oldOrchestrator).getByTestId("history-source")).toHaveText(
      "worfy",
    );
    await expect(row(FINISHED)).toContainText("Fix the flaky test");
    await expect(row(FINISHED).getByTestId("history-source")).toHaveText(
      "terminal",
    );
    await expect(row(FINISHED).getByTestId("history-branch")).toHaveText(
      "main",
    );
    await expect(row(FINISHED).getByTestId("history-resume")).toBeEnabled();
    await expect(row(RUNNING).getByTestId("history-resume")).toBeDisabled();
    await expect(row(RUNNING).getByTestId("history-resume-why")).toHaveText(
      "Still running in terminal",
    );
    await expect(row(GONE).getByTestId("history-resume")).toBeDisabled();
    await expect(row(GONE).getByTestId("history-resume-why")).toHaveText(
      "Folder no longer exists",
    );
    await expect(row(IN_WORKTREE).getByTestId("history-resume")).toBeEnabled();
    await window.screenshot({ path: test.info().outputPath("history.png") });

    // Show: a read-only Node of the finished Session.
    await row(FINISHED).getByTestId("history-show").click();
    const finishedNode = window.locator(
      `[data-testid="session-node"][data-session-id="${FINISHED}"]`,
    );
    await expect(finishedNode.getByTestId("session-node-read-only")).toHaveText(
      "read-only",
    );

    // Resume: the same Node turns live and goes on under the same session id, in the Project root.
    await window.getByTestId("sidebar-history").click();
    await row(FINISHED).getByTestId("history-resume").click();
    await expect(popover).toBeHidden();
    await expect(finishedNode).toHaveAttribute("data-live", "true");
    await expect(finishedNode.getByTestId("session-node-status")).toHaveText(
      "idle",
    );
    await finishedNode.getByTestId("session-node-input").fill("go on");
    await finishedNode.getByTestId("session-node-input").press("Enter");
    await expect(finishedNode.getByTestId("session-node-answer")).toHaveText(
      "Hello from the fake agent",
    );
    await expect(finishedNode).toHaveAttribute("data-session-id", FINISHED);
    await expect(finishedNode).toHaveAttribute("data-cwd", projectPath);
    expect(
      (await nodes(window)).find((node) => node.id === `session:${FINISHED}`)
        ?.data,
    ).toEqual({ origin: "worfy", vendor: "claude", sessionId: FINISHED });

    // Resume of a Session started in a worktree: it goes on in that worktree.
    await window.getByTestId("sidebar-history").click();
    await row(IN_WORKTREE).getByTestId("history-resume").click();
    const worktreeNode = window.locator(
      `[data-testid="session-node"][data-live="true"][data-session-id="${IN_WORKTREE}"]`,
    );
    await expect(worktreeNode).toBeVisible();
    await expect(worktreeNode).toHaveAttribute("data-cwd", worktree);
    await worktreeNode.getByTestId("session-node-input").fill("next");
    await worktreeNode.getByTestId("session-node-input").press("Enter");
    await expect(worktreeNode.getByTestId("session-node-answer")).toHaveText(
      "Hello from the fake agent",
    );
    await expect(worktreeNode).toHaveAttribute("data-session-id", IN_WORKTREE);
    // The cwd Claude Code reported in system/init: the fake agent answers with the one it was started in.
    await expect(worktreeNode).toHaveAttribute("data-cwd", worktree);
    await expect(worktreeNode.getByTestId("session-node-source")).toHaveText(
      `worfy · ${worktree}`,
    );
    await window.screenshot({ path: test.info().outputPath("resumed.png") });

    // A double click opens the live Session in the Session view, with its input field.
    await worktreeNode.getByTestId("session-node-title").dblclick();
    const sessionView = window
      .locator('.w-shell__view[data-view="session"]')
      .getByTestId("session-view");
    await expect(sessionView).toHaveAttribute("data-session-id", IN_WORKTREE);
    await expect(sessionView.locator(".w-session__title")).toHaveText(
      "Session · alpha",
    );
    await expect(sessionView.getByTestId("session-state")).toHaveText("idle");
    await expect(sessionView.getByRole("textbox")).toHaveCount(1);
    await window.getByRole("button", { name: /Canvas/ }).click();

    // A running Session is refused by main too, not only by the disabled button.
    const refused = await window.evaluate(
      async ({ projectId, sessionId }) => {
        const bridge = (globalThis as unknown as { worfy: Bridge }).worfy;
        return bridge.invoke("sessions.resume", { projectId, sessionId });
      },
      { projectId: PROJECT, sessionId: RUNNING },
    );
    expect(refused).toMatchObject({
      ok: false,
      error: expect.stringContaining("Still running in terminal") as unknown,
    });

    // worfy wrote nothing under the Claude home, nor in the Project's repository (ADR 0005).
    expect(snapshot()).toEqual(expected);
    expect(snapshot(projectPath)).toEqual(expectedProject);
  } finally {
    await launched.close();
  }
});

test("New session with an Epic frame on the Canvas: the new Node and the frame do not overlap (ADR-0032)", async () => {
  // epic-status answers one Epic with three open Tickets, so the Canvas has a frame from the start.
  mkdirSync(join(claudeHome, "bin"), { recursive: true });
  const ticket = (num: number) => ({
    epic: "demo",
    num,
    slug: `t${num}`,
    title: `0${num} — Ticket ${num}`,
    statusRaw: "open",
    state: "open",
    blockedRaw: "—",
    blockedNums: [],
    blockedParsed: true,
  });
  const answer = join(claudeHome, "epic-status.json");
  writeFileSync(
    answer,
    JSON.stringify({
      ref: "main",
      epics: [{ epic: "demo", hasSpec: true, hasMap: false }],
      tickets: [1, 2, 3].map(ticket),
    }),
  );
  const script = join(claudeHome, "bin", "epic-status");
  writeFileSync(script, catScript(answer));
  chmodSync(script, 0o755);

  const launched = await launchApp({
    env: {
      WORFY_DATA_DIR: dataDir,
      WORFY_CLAUDE_HOME: claudeHome,
      WORFY_AGENT_SCRIPT: "turn",
    },
  });
  try {
    const { window } = launched;
    await canvasReady(launched, { size: { width: 1400, height: 900 } });
    await expect(window.getByTestId("orchestrator-node")).toBeVisible();
    const frame = window.getByTestId("rf__node-epic:demo");
    await expect(frame).toBeVisible();

    await newSessionOn(window);
    const live = window.locator(
      '[data-testid="session-node"][data-live="true"]',
    );
    await expect(live).toHaveCount(1);
    const id = (await live.getAttribute("data-node-id")) ?? "";
    await panTo(window, id);
    // main put the new Node by its own rule, under the Orchestrator Node; the frame's column moved
    // out of its way rather than the Node out of the frame's.
    const saved = (await nodes(window)).find((node) => node.id === id)!;
    const orchestrator = (await nodes(window)).find(
      (node) => node.kind === "orchestrator",
    )!;
    expect({ x: saved.x, y: saved.y }).toEqual({
      x: orchestrator.x,
      y: orchestrator.y + orchestrator.h + 40,
    });
    await expect(frame).toBeVisible();
    const overlap = async () => {
      const [a, b] = [
        await frame.boundingBox(),
        await window.getByTestId(`rf__node-${id}`).boundingBox(),
      ];
      if (!a || !b) return -1;
      return (
        Math.max(
          0,
          Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
        ) *
        Math.max(
          0,
          Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
        )
      );
    };
    await expect.poll(overlap).toBe(0);
  } finally {
    await launched.close();
  }
});

test("during a turn a live Node can be neither closed nor removed", async () => {
  const launched = await launchApp({
    env: {
      WORFY_DATA_DIR: dataDir,
      WORFY_CLAUDE_HOME: claudeHome,
      WORFY_AGENT_SCRIPT: "interrupt",
    },
  });
  try {
    const { window } = launched;
    await canvasReady(launched, { size: { width: 1400, height: 900 } });
    await expect(window.getByTestId("orchestrator-node")).toBeVisible();
    await newSessionOn(window);
    const node = window.locator(
      '[data-testid="session-node"][data-live="true"]',
    );
    await expect(node).toHaveCount(1);
    await panTo(window, (await node.getAttribute("data-node-id")) ?? "");
    const [status, close] = [
      node.getByTestId("session-node-status"),
      node.getByTestId("session-node-close"),
    ];
    // Remove may be an item of the header's «⋯» menu, where the header leaves the title no room for it (worfy-polish ticket 153).
    const remove = (): Promise<Locator> => headerAction(window, node, "Remove");
    await expect(status).toHaveText("idle");
    // Idle: Close is offered; Remove waits until the Session is closed.
    await expect(close).toBeEnabled();
    await expect(await remove()).toBeDisabled();
    await closeHeaderMenu(window);

    await node.getByTestId("session-node-input").fill("count");
    await node.getByTestId("session-node-input").press("Enter");
    await expect(status).toHaveText("busy");
    await expect(close).toBeDisabled();
    await expect(close).toHaveAttribute(
      "title",
      "Interrupt the turn before closing the Session",
    );
    await expect(await remove()).toBeDisabled();
    await closeHeaderMenu(window);

    await node.getByTestId("session-node-interrupt").click();
    await expect(status).toHaveText("idle");
    await expect(close).toBeEnabled();
    await close.click();
    await expect(status).toHaveText("finished");
    await expect(await remove()).toBeEnabled();
    await (await remove()).click();
    await expect(node).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
