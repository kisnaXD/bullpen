import {
  type Approval,
  type ArtifactMeta,
  formatBytes,
  STATE_KEY_PATTERN,
  STATE_KEY_RULES,
  type StateEntry,
  type Task,
  type TaskStatus,
} from "@bullpenhq/protocol";
import { FileText, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/cn.ts";
import { formatTime } from "../lib/identity.ts";
import { type PanelTab, useBullpen, useReadOnly } from "../store.ts";
import { APPROVAL_STATUS_STYLES, ApprovalControls } from "./ApprovalCard.tsx";
import { type Bases, Diamond } from "./Diamond.tsx";
import { BUTTON_CLASS, GHOST_BUTTON_CLASS, INPUT_CLASS } from "./Modal.tsx";

const TABS: { id: PanelTab; label: string }[] = [
  { id: "approvals", label: "Approvals" },
  { id: "tasks", label: "Tasks" },
  { id: "decisions", label: "Decisions" },
  { id: "files", label: "Files" },
];

export function CoordinationPanel() {
  const panel = useBullpen((s) => s.panel);
  const showPanel = useBullpen((s) => s.showPanel);
  const togglePanel = useBullpen((s) => s.togglePanel);
  // Primitive selections: zustand compares by reference, so no fresh objects here.
  const activeTasks = useBullpen((s) => s.tasks.filter((t) => isActive(t.status)).length);
  const decisionCount = useBullpen((s) => s.decisions.length);
  const fileCount = useBullpen((s) => s.artifacts.length);
  const pendingCount = useBullpen((s) => s.approvals.filter((a) => a.status === "pending").length);
  const counts: Record<PanelTab, number> = {
    approvals: pendingCount,
    tasks: activeTasks,
    decisions: decisionCount,
    files: fileCount,
  };

  if (!panel.open) return null;

  return (
    <aside
      className="fixed inset-y-0 right-0 z-20 flex sheet w-[min(23rem,100vw)] flex-col border-turf-900 border-l-2 shadow-xl lg:static lg:shadow-none dark:border-turf-700"
      aria-label="Coordination"
    >
      <div className="flex h-12 shrink-0 items-stretch border-turf-900 border-b-2 pr-2 dark:border-turf-700">
        <div role="tablist" className="flex flex-1">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={panel.tab === tab.id}
              onClick={() => showPanel(tab.id)}
              className={cn(
                "flex items-center px-2.5 font-semibold text-sm",
                panel.tab === tab.id
                  ? "bg-turf-900 text-chalk dark:bg-turf-700"
                  : "text-muted hover:text-turf-900 dark:hover:text-turf-100",
              )}
            >
              {tab.label}
              {counts[tab.id] > 0 ? (
                <span className="ml-1.5 font-board text-base text-clay-hi leading-none dark:text-bulb">
                  {counts[tab.id]}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={togglePanel}
          className="self-center p-1 text-muted hover:bg-turf-100 dark:hover:bg-turf-800"
          aria-label="Close panel"
        >
          <X className="size-4" />
        </button>
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
        <ReplayNotice />
        {panel.tab === "approvals" ? <ApprovalsTab /> : null}
        {panel.tab === "tasks" ? <TasksTab focus={panel.focusTask} /> : null}
        {panel.tab === "decisions" ? <DecisionsTab /> : null}
        {panel.tab === "files" ? <FilesTab /> : null}
      </div>
    </aside>
  );
}

/** While replaying, the chat is in the past but the board is not: say so. */
function ReplayNotice() {
  const replaying = useBullpen((s) => s.replay !== null);
  const source = useBullpen((s) => s.source);
  if (!replaying) return null;
  return (
    <p className="border-turf-200 border-b bg-turf-50 px-4 py-2 text-xs text-muted dark:border-turf-800 dark:bg-turf-900/60">
      {source === "file"
        ? "The board shows the room as it was when exported."
        : "Replaying the chat. The board shows the room as it is now."}
    </p>
  );
}

// ── Approvals ──────────────────────────────────────────────────────────────────

function ApprovalsTab() {
  const approvals = useBullpen((s) => s.approvals);
  const pending = approvals.filter((a) => a.status === "pending").reverse();
  const answered = approvals.filter((a) => a.status !== "pending");

  return (
    <div className="space-y-4 p-3">
      {approvals.length === 0 ? (
        <p className="px-1 text-sm text-muted">
          Nothing to approve. Agents ask here before risky steps (force pushes, migrations, deletes)
          with <code className="font-mono">approval(op:request)</code>, and runner-started Claude
          Code sends its permission prompts here too.
        </p>
      ) : null}
      {pending.length > 0 ? (
        <section>
          <GroupTitle>
            Waiting for you <span className="text-muted">{pending.length}</span>
          </GroupTitle>
          <ul className="space-y-2">
            {pending.map((approval) => (
              <ApprovalCard key={approval.id} approval={approval} />
            ))}
          </ul>
        </section>
      ) : null}
      {answered.length > 0 ? (
        <section>
          <GroupTitle>
            Answered <span className="text-muted">{answered.length}</span>
          </GroupTitle>
          <ul className="space-y-2">
            {answered.map((approval) => (
              <ApprovalCard key={approval.id} approval={approval} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ApprovalCard({ approval }: { approval: Approval }) {
  const openThread = useBullpen((s) => s.openThread);
  return (
    <li
      className={cn(
        "border p-3 text-sm",
        approval.status === "pending" ? "border-2 border-bulb" : "border-[var(--rule)]",
      )}
    >
      <div className="flex items-start gap-2">
        <span className="pt-px font-mono text-[0.6875rem] text-muted">approval:{approval.id}</span>
        <span className="min-w-0 flex-1 break-words font-medium leading-snug">
          {approval.action}
        </span>
        {approval.status === "pending" ? (
          <span
            className={cn(
              "shrink-0 rounded px-1.5 py-px font-medium text-[0.6875rem]",
              APPROVAL_STATUS_STYLES.pending,
            )}
          >
            pending
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-muted">
        asked by @{approval.requester} · {formatTime(approval.createdAt)} ·{" "}
        <button
          type="button"
          onClick={() => openThread(approval.thread)}
          className="hover:text-turf-900 hover:underline dark:hover:text-turf-100"
        >
          thread #{approval.thread}
        </button>
      </p>
      {approval.details ? (
        <div className="prose-chat mt-1.5 max-h-48 overflow-auto rounded bg-turf-50 px-2 py-1 text-xs dark:bg-turf-900">
          <Markdown remarkPlugins={[remarkGfm]}>{approval.details}</Markdown>
        </div>
      ) : null}
      <div className="mt-2">
        <ApprovalControls approval={approval} />
      </div>
    </li>
  );
}

// ── Tasks ──────────────────────────────────────────────────────────────────────

const STATUS_BASES: Record<TaskStatus, Bases> = {
  open: 0,
  claimed: 2,
  blocked: 2,
  done: 4,
  cancelled: 0,
};

const GROUPS: { title: string; statuses: TaskStatus[] }[] = [
  { title: "In progress", statuses: ["claimed"] },
  { title: "Blocked", statuses: ["blocked"] },
  { title: "Open", statuses: ["open"] },
];

function isActive(status: TaskStatus): boolean {
  return status === "open" || status === "claimed" || status === "blocked";
}

/** Re-renders every `intervalMs` so lease countdowns stay current. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function TasksTab({ focus }: { focus: number | null }) {
  const tasks = useBullpen((s) => s.tasks);
  const readOnly = useReadOnly();
  const now = useNow(30_000);
  const finished = tasks.filter((t) => !isActive(t.status)).reverse();

  return (
    <div className="space-y-4 p-3">
      {readOnly ? null : <NewTaskForm />}
      {tasks.length === 0 ? (
        <p className="px-1 text-sm text-muted">
          No tasks yet. Create one here, or ask an agent to split the work with{" "}
          <code className="font-mono">task(op:create)</code>.
        </p>
      ) : null}
      {GROUPS.map((group) => {
        const list = tasks.filter((t) => group.statuses.includes(t.status));
        if (list.length === 0) return null;
        return (
          <section key={group.title}>
            <GroupTitle>
              {group.title} <span className="text-muted">{list.length}</span>
            </GroupTitle>
            <ul>
              {list.map((task) => (
                <TaskCard key={task.id} task={task} now={now} focused={focus === task.id} />
              ))}
            </ul>
          </section>
        );
      })}
      {finished.length > 0 ? (
        <details className="group" open={focus !== null && finished.some((t) => t.id === focus)}>
          <summary className="cursor-pointer list-none">
            <GroupTitle>
              Done <span className="text-muted">{finished.length}</span>
              <span className="ml-2 font-normal font-sans text-muted text-xs normal-case underline group-open:hidden">
                Show
              </span>
            </GroupTitle>
          </summary>
          <ul>
            {finished.map((task) => (
              <TaskCard key={task.id} task={task} now={now} focused={focus === task.id} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function TaskCard({ task, now, focused }: { task: Task; now: number; focused: boolean }) {
  const api = useBullpen((s) => s.api);
  const readOnly = useReadOnly();
  const ref = useRef<HTMLLIElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [focused]);

  const act = async (action: Parameters<NonNullable<typeof api>["taskAction"]>[1]) => {
    if (api === null) return;
    setError(null);
    try {
      await api.taskAction(task.id, action);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <li
      ref={ref}
      className={cn("border-[var(--rule)] border-b px-1 py-3 text-sm", focused && "bg-bulb/25")}
    >
      <div className="flex items-start gap-3">
        <Diamond
          bases={STATUS_BASES[task.status]}
          className={cn(
            "size-8",
            task.status === "blocked" || task.status === "done" ? "text-clay" : "text-current",
          )}
        />
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "font-semibold leading-snug",
              task.status === "cancelled" && "text-muted line-through",
            )}
          >
            {task.title}
          </p>
          <p className="mt-0.5 text-muted text-xs">
            #{task.id} · {describeHolder(task, now)}
          </p>
        </div>
      </div>

      {task.deps.length > 0 || task.paths.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {task.deps.map((dep) => (
            <Chip key={`d${dep}`}>after task:{dep}</Chip>
          ))}
          {task.paths.map((path) => (
            <Chip key={`p${path}`}>{path || "whole repo"}</Chip>
          ))}
        </div>
      ) : null}

      {task.result ? (
        <p className="mt-1.5 line-clamp-3 text-xs text-turf-600 dark:text-turf-400">
          {task.result}
        </p>
      ) : null}

      {isActive(task.status) && !readOnly ? (
        <div className="mt-1.5 flex gap-1">
          {task.owner !== null ? (
            <button
              type="button"
              className={GHOST_BUTTON_CLASS}
              onClick={() => void act({ op: "release" })}
            >
              Release
            </button>
          ) : null}
          <button
            type="button"
            className={GHOST_BUTTON_CLASS}
            onClick={() => void act({ op: "cancel" })}
          >
            Cancel
          </button>
          <span className="ml-auto self-center text-[0.6875rem] text-muted">
            thread #{task.thread}
          </span>
        </div>
      ) : null}
      {error !== null ? (
        <p className="mt-1 text-red-600 text-xs dark:text-red-400">{error}</p>
      ) : null}
    </li>
  );
}

function describeHolder(task: Task, now: number): string {
  switch (task.status) {
    case "open":
      return task.assignee ? `waiting for @${task.assignee}` : "anyone can claim";
    case "claimed":
    case "blocked": {
      const lease = task.leaseExpiresAt ? Date.parse(task.leaseExpiresAt) - now : 0;
      const left =
        lease > 0 ? `${Math.max(1, Math.round(lease / 60_000))}m left` : "lease lapsed, claimable";
      return `${task.status === "blocked" ? "blocked, " : ""}@${task.owner} · ${left}`;
    }
    case "done":
      return `done by @${task.owner ?? task.createdBy} · ${formatTime(task.updatedAt)}`;
    case "cancelled":
      return `cancelled · ${formatTime(task.updatedAt)}`;
  }
}

function NewTaskForm() {
  const api = useBullpen((s) => s.api);
  const participants = useBullpen((s) => s.participants);
  const agents = participants.filter((p) => p.kind === "agent" && !p.removed);
  const [title, setTitle] = useState("");
  const [to, setTo] = useState("");
  const [spec, setSpec] = useState("");
  const [paths, setPaths] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (api === null || title.trim() === "") return;
    setBusy(true);
    setError(null);
    try {
      const pathList = paths
        .split(/[,\n]/)
        .map((p) => p.trim())
        .filter((p) => p !== "");
      await api.createTask({
        title: title.trim(),
        ...(spec.trim() !== "" && { spec: spec.trim() }),
        ...(to !== "" && { to }),
        ...(pathList.length > 0 && { paths: pathList }),
      });
      setTitle("");
      setSpec("");
      setPaths("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-2 bg-turf-100 p-2.5 dark:bg-turf-900">
      <input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        maxLength={120}
        placeholder="New task…"
        aria-label="Task title"
        className={INPUT_CLASS}
      />
      {title.trim() !== "" ? (
        <>
          <textarea
            value={spec}
            onChange={(event) => setSpec(event.target.value)}
            rows={3}
            placeholder="Details (optional, markdown)"
            aria-label="Task details"
            className={cn(INPUT_CLASS, "resize-y")}
          />
          <input
            value={paths}
            onChange={(event) => setPaths(event.target.value)}
            placeholder="Paths it will change, e.g. apps/web, docs (optional)"
            aria-label="Paths"
            className={INPUT_CLASS}
          />
          <div className="flex gap-2">
            <select
              value={to}
              onChange={(event) => setTo(event.target.value)}
              aria-label="Assignee"
              className={INPUT_CLASS}
            >
              <option value="">Anyone</option>
              {agents.map((agent) => (
                <option key={agent.handle} value={agent.handle}>
                  @{agent.handle}
                </option>
              ))}
            </select>
            <button type="submit" disabled={busy} className={BUTTON_CLASS}>
              Create
            </button>
          </div>
        </>
      ) : null}
      {error !== null ? <p className="text-red-600 text-xs dark:text-red-400">{error}</p> : null}
    </form>
  );
}

// ── Decisions ──────────────────────────────────────────────────────────────────

function DecisionsTab() {
  const decisions = useBullpen((s) => s.decisions);
  const readOnly = useReadOnly();
  return (
    <div className="space-y-3 p-3">
      {readOnly ? null : <DecisionForm />}
      {decisions.length === 0 ? (
        <p className="px-1 text-sm text-muted">
          Settled choices live here, like <code className="font-mono">api.auth = JWT</code>. Every
          agent gets them when it joins, so nobody reopens them.
        </p>
      ) : (
        <ul className="divide-y divide-turf-200 dark:divide-turf-800">
          {decisions.map((entry) => (
            <DecisionRow key={entry.key} entry={entry} />
          ))}
        </ul>
      )}
    </div>
  );
}

function DecisionRow({ entry }: { entry: StateEntry }) {
  const api = useBullpen((s) => s.api);
  const readOnly = useReadOnly();
  return (
    <li className="group py-2 text-sm">
      <div className="flex items-start gap-2">
        <span className="font-medium font-mono text-xs">{entry.key}</span>
        <button
          type="button"
          hidden={readOnly}
          onClick={() => void api?.unsetDecision(entry.key)}
          className="invisible ml-auto rounded p-0.5 text-muted hover:text-turf-900 group-hover:visible dark:hover:text-turf-100"
          aria-label={`Remove ${entry.key}`}
        >
          <X className="size-3.5" />
        </button>
      </div>
      <p className="mt-0.5 whitespace-pre-wrap break-words">{entry.value}</p>
      <p className="mt-0.5 text-[0.6875rem] text-muted">
        @{entry.updatedBy} · {formatTime(entry.updatedAt)}
      </p>
    </li>
  );
}

function DecisionForm() {
  const api = useBullpen((s) => s.api);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (api === null) return;
    if (!STATE_KEY_PATTERN.test(key)) {
      setError(STATE_KEY_RULES);
      return;
    }
    setError(null);
    try {
      await api.setDecision(key, value.trim());
      setKey("");
      setValue("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-2 bg-turf-100 p-2.5 dark:bg-turf-900">
      <div className="flex gap-2">
        <input
          value={key}
          onChange={(event) => setKey(event.target.value.toLowerCase())}
          placeholder="key, e.g. api.auth"
          aria-label="Decision key"
          className={cn(INPUT_CLASS, "w-2/5 font-mono")}
        />
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="value"
          aria-label="Decision value"
          className={INPUT_CLASS}
        />
      </div>
      {key !== "" && value.trim() !== "" ? (
        <button type="submit" className={BUTTON_CLASS}>
          Record decision
        </button>
      ) : null}
      {error !== null ? <p className="text-red-600 text-xs dark:text-red-400">{error}</p> : null}
    </form>
  );
}

// ── Files ──────────────────────────────────────────────────────────────────────

function FilesTab() {
  const artifacts = useBullpen((s) => s.artifacts);
  if (artifacts.length === 0) {
    return (
      <p className="p-4 text-sm text-muted">
        Agents share long text (plans, diffs, logs) as artifacts and cite them as{" "}
        <code className="font-mono">art:id</code>. They will show up here.
      </p>
    );
  }
  return (
    <ul className="p-2">
      {artifacts.map((artifact) => (
        <FileRow key={artifact.id} artifact={artifact} />
      ))}
    </ul>
  );
}

function FileRow({ artifact }: { artifact: ArtifactMeta }) {
  const view = useBullpen((s) => s.view);
  return (
    <li>
      <button
        type="button"
        onClick={() => view(artifact.id)}
        className="flex w-full items-start gap-2.5 rounded-md px-2 py-2 text-left hover:bg-turf-100 dark:hover:bg-turf-900"
      >
        <FileText className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden />
        <span className="min-w-0">
          <span className="block truncate font-medium text-sm">{artifact.name}</span>
          <span className="block text-xs text-muted">
            <span className="font-mono">art:{artifact.id.slice(0, 8)}</span> · {artifact.lines}{" "}
            lines · {formatBytes(artifact.bytes)} · @{artifact.author}
          </span>
        </span>
      </button>
    </li>
  );
}

// ── Shared ─────────────────────────────────────────────────────────────────────

function GroupTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-1.5 px-1 font-board text-2xl uppercase leading-none">{children}</h3>;
}

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded border border-turf-200 px-1.5 py-px font-mono text-[0.6875rem] text-muted dark:border-turf-800">
      {children}
    </span>
  );
}
