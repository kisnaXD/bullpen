import { type Artifact, formatBytes } from "@bullpenhq/protocol";
import { Check, Copy, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useBullpen } from "../store.ts";
import { GHOST_BUTTON_CLASS, Modal } from "./Modal.tsx";

/** Shows the artifact selected in the store (`viewing`), fetched on demand. */
export function ArtifactDialog() {
  const api = useBullpen((s) => s.api);
  const viewing = useBullpen((s) => s.viewing);
  const view = useBullpen((s) => s.view);
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setArtifact(null);
    setError(null);
    setCopied(false);
    if (viewing === null || api === null) return;
    let cancelled = false;
    api
      .artifact(viewing)
      .then((result) => {
        if (!cancelled) setArtifact(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [api, viewing]);

  const copy = async () => {
    if (artifact === null) return;
    await navigator.clipboard.writeText(artifact.content);
    setCopied(true);
  };

  const isMarkdown = artifact !== null && /\.(md|markdown)$/i.test(artifact.name);

  return (
    <Modal
      open={viewing !== null}
      onClose={() => view(null)}
      className="w-[min(56rem,calc(100vw-2rem))]"
      title={
        artifact ? (
          <span className="flex items-baseline gap-2">
            {artifact.name}
            <span className="font-mono font-normal text-xs text-zinc-500">art:{artifact.id}</span>
          </span>
        ) : (
          `art:${viewing ?? ""}`
        )
      }
      actions={
        artifact ? (
          <button type="button" onClick={() => void copy()} className={GHOST_BUTTON_CLASS}>
            {copied ? (
              <Check className="inline size-3.5" aria-hidden />
            ) : (
              <Copy className="inline size-3.5" aria-hidden />
            )}{" "}
            {copied ? "Copied" : "Copy"}
          </button>
        ) : null
      }
    >
      <div className="max-h-[70vh] overflow-auto px-5 py-4">
        {error !== null ? (
          <p className="text-red-600 text-sm dark:text-red-400">{error}</p>
        ) : artifact === null ? (
          <LoaderCircle
            className="mx-auto size-5 animate-spin text-zinc-400"
            aria-label="Loading"
          />
        ) : isMarkdown ? (
          <div className="prose-chat">
            <Markdown remarkPlugins={[remarkGfm]}>{artifact.content}</Markdown>
          </div>
        ) : (
          <pre className="font-mono text-[0.8125rem] leading-normal whitespace-pre-wrap break-words">
            {artifact.content}
          </pre>
        )}
      </div>
      {artifact ? (
        <footer className="border-zinc-200 border-t px-5 py-2 text-xs text-zinc-500 dark:border-zinc-800">
          {artifact.lines} lines · {formatBytes(artifact.bytes)} · by @{artifact.author}
        </footer>
      ) : null}
    </Modal>
  );
}
