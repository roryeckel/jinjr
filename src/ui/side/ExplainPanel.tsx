/** A plain-language overview of the template: what it reads, what it writes, how it is structured. */
import { useMemo } from "react";
import { findGuards } from "../../core/analyze/lints";
import { unseenCaptures } from "../../core/coverage";
import { ALWAYS_PASSED, defaultText, KNOWN_VARIABLES, UNDEFINED_NOTE } from "../../core/analyze/variables";
import type { StmtSeg } from "../../core/lexer";
import type { BlockNode, Node } from "../../core/structure";
import { findTokens } from "../../core/tokens";
import { currentTrace, useStore } from "../../state/store";
import { Badge, cx } from "../kit";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** Tags inside captures the trace saw nothing of; see unseenCaptures. */
function useUnseen(): Set<number> | null {
  const analysis = useStore((s) => s.analysis);
  const trace = useStore(currentTrace);
  return useMemo(() => (trace ? unseenCaptures(analysis, trace) : null), [analysis, trace]);
}

function Outline({ nodes, depth = 0, unseen }: { nodes: Node[]; depth?: number; unseen: Set<number> | null }) {
  const lexed = useStore((s) => s.analysis.lexed);
  const trace = useStore(currentTrace);
  const pinned = useStore((s) => s.pinned?.seg);
  const blocks = nodes.filter((n): n is BlockNode => n.kind === "block");
  return (
    <>
      {blocks.map((block) =>
        block.branches.map((branch) => {
          const tag = lexed.segments[branch.tag] as StmtSeg;
          const head = lexed.source.slice(tag.innerStart, tag.innerEnd).replace(/\s+/g, " ").trim();
          // Inside a capture that was never printed, the trace cannot tell whether a branch ran.
          const marked = ["if", "for", "macro"].includes(block.type) && !unseen?.has(branch.tag);
          const hits = branch.label === "for" ? trace?.iterations.get(branch.tag) : trace?.branchHits.get(branch.tag);
          return (
            <div key={branch.tag}>
              <button
                type="button"
                onClick={() => useStore.setState({ pinned: { seg: branch.tag, from: "panel" }, step: null })}
                onMouseEnter={() => useStore.setState({ hover: { seg: branch.tag, from: "panel" } })}
                onMouseLeave={() => useStore.setState({ hover: null })}
                className={cx(
                  "flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left hover:bg-sunken",
                  pinned === branch.tag && "bg-accent-soft",
                  trace && marked && !hits && "opacity-45",
                )}
                style={{ paddingLeft: 6 + depth * 14 }}
              >
                <code className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                  <span className="j-stmt">{tag.name}</span>
                  {head.slice(tag.name.length)}
                </code>
                {trace && marked && (
                  <span className="shrink-0 text-[10.5px] text-muted">
                    {branch.label === "for" ? `×${hits ?? 0}` : hits ? (hits > 1 ? `taken ×${hits}` : "taken") : "not taken"}
                  </span>
                )}
              </button>
              <Outline nodes={branch.children} depth={depth + 1} unseen={unseen} />
            </div>
          );
        }),
      )}
    </>
  );
}

export function ExplainPanel() {
  const analysis = useStore((s) => s.analysis);
  const variables = useStore((s) => s.variables);
  const defaults = useStore((s) => s.defaults);
  const vars = useStore((s) => s.ws.vars);
  const tools = useStore((s) => s.ws.tools);
  const documents = useStore((s) => s.ws.documents);
  const known = useStore((s) => s.ws.tokenizer.addedTokens);
  const { source, segments, error } = analysis.lexed;

  const literals = useMemo(() => {
    const seen = new Set<string>();
    for (const m of findTokens(source, known)) if (m.kind === "special") seen.add(source.slice(m.start, m.end));
    return [...seen];
  }, [source, known]);
  const guards = useMemo(() => findGuards(analysis), [analysis]);
  const counts = useMemo(() => {
    const c = { text: 0, expr: 0, stmt: 0, comment: 0 };
    for (const seg of segments) c[seg.kind]++;
    return c;
  }, [segments]);
  // transformers always passes tools and documents, but as None when Inputs has none.
  const asNone = new Set([...(tools === null ? ["tools"] : []), ...(documents === null ? ["documents"] : [])]);
  const provided = new Set([...Object.keys(vars), ...ALWAYS_PASSED.filter((name) => !asNone.has(name))]);
  const isDefaulted = (name: string) => !provided.has(name) && !asNone.has(name) && Object.hasOwn(defaults, name);
  const isUndefined = (name: string) => !provided.has(name) && !asNone.has(name) && !Object.hasOwn(defaults, name);
  const inputTitle = (name: string) => {
    if (asNone.has(name)) return `Passed as None: no ${name} are set in Inputs → Tools.`;
    const description = KNOWN_VARIABLES[name]?.description ?? "A keyword argument you pass to apply_chat_template.";
    if (isDefaulted(name)) return `${description} Not set; template default: ${defaultText(defaults[name]) ?? "no single value"}.`;
    return isUndefined(name) ? `${description} Not set. ${UNDEFINED_NOTE}` : description;
  };
  const hasBlocks = analysis.structure.root.some((n) => n.kind === "block");
  const unseen = useUnseen();

  return (
    <div className="h-full overflow-auto p-3">
      {(error ?? analysis.structure.error) && (
        <p className="mb-3 rounded-md bg-warn-soft px-2 py-1.5 text-[12px] text-warn">
          {(error ?? analysis.structure.error)!.message}
        </p>
      )}
      <Section title="Reads">
        <div className="flex flex-wrap gap-1.5">
          {variables.map((name) => (
            <span
              key={name}
              title={inputTitle(name)}
              className={cx(
                "rounded-md border px-1.5 py-0.5 font-mono text-[11.5px]",
                provided.has(name)
                  ? "border-line"
                  : asNone.has(name)
                    ? "border-dashed border-faint text-muted"
                    : isDefaulted(name)
                      ? "border-dashed border-accent"
                      : "border-dashed border-warn text-warn",
              )}
            >
              {name}
            </span>
          ))}
          {!variables.length && <span className="text-muted">No inputs at all.</span>}
        </div>
        {variables.some(isDefaulted) && (
          <p className="mt-1.5 text-[11.5px] text-muted">
            Not set, so the template used its own default:{" "}
            <span className="whitespace-pre-wrap">
              {variables
                .filter(isDefaulted)
                .map((name) => `${name} = ${defaultText(defaults[name]) ?? "no single value"}`)
                .join(", ")}
            </span>
            .
          </p>
        )}
        {variables.some(isUndefined) && (
          <p className="mt-1.5 text-[11.5px] text-muted">Names in the warning colour are not set in Inputs, so the template sees them as undefined.</p>
        )}
        {variables.some((n) => asNone.has(n)) && (
          <p className="mt-1.5 text-[11.5px] text-muted">Dashed grey names are passed as None: none are set in Inputs → Tools.</p>
        )}
      </Section>

      <Section title="Writes these special tokens">
        <div className="flex flex-wrap gap-1.5">
          {literals.map((token) => (
            <span key={token} className="out"><span className="tok px-1">{token}</span></span>
          ))}
          {!literals.length && <span className="text-muted">None written as literal text (they may come from variables such as bos_token).</span>}
        </div>
      </Section>

      {guards.length > 0 && (
        <Section title="Refuses input with">
          <ul className="space-y-1">
            {guards.map((guard, i) => (
              <li key={i}>
                <button
                  type="button"
                  className="w-full rounded-md border border-line px-2 py-1 text-left text-[12px] hover:bg-sunken"
                  onClick={() => useStore.setState({ lintRange: guard.range })}
                >
                  “{guard.message}”
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Structure">
        {hasBlocks ? (
          <Outline nodes={analysis.structure.root} unseen={unseen} />
        ) : (
          <p className="text-muted">No loops or conditions.</p>
        )}
        <p className="mt-2 flex flex-wrap gap-1.5 text-[11.5px] text-muted">
          <Badge>{counts.stmt} statements</Badge>
          <Badge>{counts.expr} values</Badge>
          <Badge>{counts.text} text pieces</Badge>
          <Badge>{source.length.toLocaleString()} chars</Badge>
        </p>
      </Section>
      <p className="text-[11.5px] text-faint">Hover any word in the template for what it does. Faded code did not run with the current inputs.</p>
    </div>
  );
}
