import { BookOpen, ChevronDown, Copy, FolderOpen, GraduationCap, Link2, ListIndentIncrease, Save, Settings as SettingsIcon, Upload, Wand2, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { encodeShare } from "../core/share";
import { toSaved, toShared } from "../core/workspace";
import { useStore, type LeftTab, type SideTab } from "../state/store";
import { BuilderDialog } from "./dialogs/BuilderDialog";
import { CompareDialog } from "./dialogs/CompareDialog";
import { ImportDialog } from "./dialogs/ImportDialog";
import { applyTheme, SettingsDialog } from "./dialogs/SettingsDialog";
import { InputsPanel } from "./InputsPanel";
import { Badge, Button, buttonClass, copyText, download, IconButton, Menu, MenuItem, Pane, Tabs } from "./kit";
import { LearnPanel } from "./left/LearnPanel";
import { LibraryPanel, useSaveCurrent } from "./left/LibraryPanel";
import { ReferencePanel } from "./left/ReferencePanel";
import { EngineBanner, OutputView } from "./OutputView";
import { PaneLayout } from "./PaneLayout";
import { DiffPanel } from "./side/DiffPanel";
import { ExplainPanel } from "./side/ExplainPanel";
import { LintsPanel, useLints } from "./side/LintsPanel";
import { MatrixPanel } from "./side/MatrixPanel";
import { RunPanel } from "./side/RunPanel";
import { TokensPanel } from "./side/TokensPanel";
import { TracePanel } from "./side/TracePanel";
import { Split } from "./Split";
import { TemplateEditor, type TemplateEditorHandle } from "./TemplateEditor";

// The wordmark's j, drawn twice: a top-left spur, the stem, and a squared-off hook.
const wordmarkJ = "M2.2 11.5H5.8V19.4C5.8 21.1 4.7 21.9 3.2 21.9H0.6";

function Logo() {
  return (
    <a href="./" className="flex items-center gap-2" aria-label="jinjr home">
      <svg viewBox="3 3 26 26" width="24" height="24" aria-hidden="true">
        <rect x="4" y="5" width="24" height="8" rx="2.5" fill="var(--logo-0)" />
        <path d="M13 12H19L16.9 15.6Q16 17 15.1 15.6Z" fill="var(--logo-0)" />
        <rect x="6" y="15" width="7" height="12" rx="2.5" fill="var(--logo-1)" />
        <rect x="19" y="15" width="7" height="12" rx="2.5" fill="var(--logo-2)" />
      </svg>
      {/* "jinjr" with its three dots drawn as highlights, then a text cursor. */}
      <svg viewBox="-0.4 5.2 48.6 18.6" width="52" height="20" aria-hidden="true">
        <g fill="none" stroke="var(--ink)" strokeWidth="3">
          <path d={wordmarkJ} />
          <path d="M9.6 11.5H12.75V18.5M9.3 18.5H16" />
          <path d="M18.85 10V20M18.85 14.2C18.85 11.7 20.3 11.5 22 11.5C23.9 11.5 25.2 12.4 25.2 14.8V20" />
          <path d={wordmarkJ} transform="translate(26.25)" />
          <path d="M37.7 10V20M37.7 14.6C37.7 12 39.5 11.5 41.4 11.5C42.6 11.5 43.5 11.7 44.4 12.2" />
        </g>
        <rect x="2.1" y="5.6" width="5.3" height="3" rx="1" fill="var(--logo-0)" />
        <rect x="9.275" y="5.6" width="5.3" height="3" rx="1" fill="var(--logo-1)" />
        <rect x="28.35" y="5.6" width="5.3" height="3" rx="1" fill="var(--logo-2)" />
        <rect x="46.4" y="5.6" width="1.4" height="16.6" fill="var(--ink)" />
      </svg>
    </a>
  );
}

const SOURCE_URL = "https://github.com/roryeckel/jinjr";

// The GitHub mark (Octicons mark-github, MIT). lucide-react has no brand icons.
function GitHubMark({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="currentColor" className="shrink-0" aria-hidden="true">
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  );
}

const fileBase = (name: string) => name.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "chat_template";

function ExportMenu() {
  const notify = useStore((s) => s.notify);
  const patchInput = useRef<HTMLInputElement>(null);
  const ws = () => useStore.getState().ws;
  const copy = async (text: string, what: string) => notify((await copyText(text)) ? `${what} copied` : "Could not copy");

  const patchConfig = async (file: File | undefined) => {
    if (!file) return;
    let config: unknown;
    try {
      config = JSON.parse(await file.text());
    } catch {
      notify("That file is not valid JSON");
      return;
    }
    if (typeof config !== "object" || config === null || Array.isArray(config)) {
      notify(`${file.name} is not a config file: it should hold a JSON object`);
      return;
    }
    download(file.name, JSON.stringify({ ...config, chat_template: ws().template }, null, 2) + "\n", "application/json");
    notify(`Downloaded ${file.name} with the new chat_template`);
  };

  return (
    <>
      <Menu label={<>Export <ChevronDown size={12} /></>} align="right">
        {(close) => {
          const item = (label: string, hint: string, action: () => void) => (
            <MenuItem key={label} hint={hint} onClick={() => { action(); close(); }}>{label}</MenuItem>
          );
          return (
            <>
              {item("Download .jinja", "The file name transformers saves templates under.", () => download("chat_template.jinja", ws().template))}
              {item("Download chat_template.json", "A JSON file with a chat_template key.", () =>
                download("chat_template.json", JSON.stringify({ chat_template: ws().template }, null, 2) + "\n", "application/json"))}
              {item("Put into a tokenizer_config.json…", "Choose your file; its chat_template is replaced and the result downloaded.", () => patchInput.current?.click())}
              {item("Copy as JSON string", "Escaped, ready to paste into a config file.", () => void copy(JSON.stringify(ws().template), "JSON string"))}
              {item("Copy Python snippet", "Sets tokenizer.chat_template.", () =>
                void copy(`tokenizer.chat_template = ${JSON.stringify(ws().template)}\n`, "Python snippet"))}
              {item("Download workspace", "Template plus messages, tools and variables.", () =>
                download(`${fileBase(ws().name)}.jinjr.json`, JSON.stringify(toSaved(ws()), null, 2) + "\n", "application/json"))}
            </>
          );
        }}
      </Menu>
      <input ref={patchInput} type="file" accept=".json" className="hidden" onChange={(event) => { void patchConfig(event.target.files?.[0]); event.target.value = ""; }} />
    </>
  );
}

function Header() {
  const name = useStore((s) => s.ws.name);
  const source = useStore((s) => s.ws.source);
  const siblings = useStore((s) => s.ws.siblings);
  const leftTab = useStore((s) => s.leftTab);
  const lessonId = useStore((s) => s.lessonId);
  const patchWs = useStore((s) => s.patchWs);
  const notify = useStore((s) => s.notify);
  const save = useSaveCurrent();

  const toggleLeft = (tab: LeftTab) => useStore.setState({ leftTab: leftTab === tab ? null : tab });
  const share = async () => {
    const { ws } = useStore.getState();
    const url = `${location.origin}${location.pathname}${encodeShare(toShared(ws))}`;
    const contents = !ws.compare
      ? "the template and inputs"
      : ws.compare.repo
        ? `the template and inputs, and names ${ws.compare.repo} to compare with`
        : `the template, the inputs and “${ws.compare.title}”, which it is compared with`;
    notify((await copyText(url)) ? `Share link copied (${(url.length / 1024).toFixed(1)} KB). It contains ${contents}.` : "Could not copy the link");
  };
  const nav: { id: LeftTab; label: string; icon: ReactNode }[] = [
    { id: "library", label: "Library", icon: <FolderOpen size={14} /> },
    { id: "learn", label: "Learn", icon: <GraduationCap size={14} /> },
    { id: "reference", label: "Reference", icon: <BookOpen size={14} /> },
  ];

  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line bg-panel px-3 py-1.5">
      <Logo />
      <nav className="ml-2 flex items-center gap-0.5" aria-label="Side panels">
        {nav.map((item) => (
          // The label is hidden on narrow screens, where the icon stands alone.
          <Button key={item.id} variant="ghost" active={leftTab === item.id} aria-pressed={leftTab === item.id} aria-label={item.label} title={item.label} onClick={() => toggleLeft(item.id)}>
            {item.icon} <span className="hidden lg:inline">{item.label}</span>
          </Button>
        ))}
      </nav>
      <div className="mx-1 h-5 w-px bg-line max-sm:hidden" />
      <input
        aria-label="Template name"
        className="h-7.5 min-w-24 flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 text-[13px] font-semibold hover:border-line focus:border-accent focus:outline-none sm:max-w-72"
        value={name}
        onChange={(event) => patchWs({ name: event.target.value })}
      />
      {lessonId && <Badge tone="accent">lesson</Badge>}
      {source?.repo && (
        <a
          className="hidden items-center gap-1 truncate font-mono text-[11.5px] text-muted hover:text-accent md:flex"
          href={`https://huggingface.co/${source.repo}`}
          target="_blank"
          rel="noreferrer"
          title={`From ${source.origin ?? "the Hub"}${source.revision ? ` at ${source.revision}` : ""}`}
        >
          {source.repo}
        </a>
      )}
      {siblings.length > 1 && (
        <select
          aria-label="Template variant"
          title="This model ships several templates. transformers (4.42 and later) uses tool_use when there is one and tools are passed, otherwise default. Picking rag or tool_use adds a sample document or tool if none is passed, swapping an unedited example for the matching one; switching away puts the inputs back if the conversation has not changed since. Edits to a template stay with it when you switch away."
          className="h-7 rounded-md border border-line bg-panel px-1 text-[12px]"
          value={source?.templateName}
          onChange={(event) => useStore.getState().switchTemplate(event.target.value)}
        >
          {siblings.map((t) => <option key={t.name}>{t.name}</option>)}
        </select>
      )}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
        <Button aria-label="Import" title="Import a template" onClick={() => useStore.setState({ dialog: "import" })}><Upload size={13} /> <span className="max-sm:hidden">Import</span></Button>
        <Button aria-label="Build" onClick={() => useStore.setState({ dialog: "builder" })} title="Build a new template from a few choices"><Wand2 size={13} /> <span className="hidden xl:inline">Build</span></Button>
        <Button aria-label="Save" onClick={() => void save()} title="Save in this browser"><Save size={13} /> <span className="hidden xl:inline">Save</span></Button>
        <ExportMenu />
        <Button variant="primary" onClick={() => void share()}><Link2 size={13} /> Share</Button>
        <a
          className={buttonClass({ variant: "ghost", size: "sm", className: "!w-6 !px-0" })}
          href={SOURCE_URL}
          target="_blank"
          rel="noreferrer"
          aria-label="Source code on GitHub"
          title="Source code on GitHub"
        >
          <GitHubMark size={15} />
        </a>
        <IconButton label="Settings" onClick={() => useStore.setState({ dialog: "settings" })}><SettingsIcon size={15} /></IconButton>
      </div>
    </header>
  );
}

function SideTools() {
  const tab = useStore((s) => s.sideTab);
  const lints = useLints();
  const warnings = lints.filter((l) => l.severity === "warn").length;
  const items: { id: SideTab; label: string; badge?: ReactNode }[] = [
    { id: "explain", label: "Explain" },
    { id: "trace", label: "Trace" },
    { id: "matrix", label: "Matrix" },
    { id: "lints", label: "Lints", badge: warnings ? <Badge tone="warn">{warnings}</Badge> : undefined },
    { id: "diff", label: "Diff" },
    { id: "tokens", label: "Tokens" },
    { id: "run", label: "Run" },
  ];
  return (
    <Pane title="Tools" actions={<Tabs items={items} value={tab} onChange={(id) => useStore.setState({ sideTab: id })} />}>
      {tab === "explain" && <ExplainPanel />}
      {tab === "trace" && <TracePanel />}
      {tab === "matrix" && <MatrixPanel />}
      {tab === "lints" && <LintsPanel />}
      {tab === "diff" && <DiffPanel />}
      {tab === "tokens" && <TokensPanel />}
      {tab === "run" && <RunPanel />}
    </Pane>
  );
}

function TemplatePane() {
  const editor = useRef<TemplateEditorHandle>(null);
  const lintRange = useStore((s) => s.lintRange);
  const notify = useStore((s) => s.notify);
  return (
    <Pane
      title="Template"
      actions={
        <>
          <span className="text-[11.5px] text-faint">Jinja2 · hover for docs</span>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Format template"
            aria-keyshortcuts="Shift+Alt+F"
            title="Format template (Shift+Alt+F)"
            onClick={() => editor.current?.format()}
          >
            <ListIndentIncrease size={14} />
            Format
          </Button>
          <IconButton
            label="Copy template"
            onClick={async () => notify((await copyText(useStore.getState().ws.template)) ? "Template copied" : "Could not copy")}
          >
            <Copy size={13} />
          </IconButton>
        </>
      }
    >
      <TemplateEditor ref={editor} lintRange={lintRange} />
    </Pane>
  );
}

/** The workspace's panes. They start with the template beside the output and the inputs beside the tools, which is also the order they stack in on a narrow screen. */
const PANES = { template: <TemplatePane />, output: <OutputView />, inputs: <InputsPanel />, tools: <SideTools /> };

const LEFT_TITLES: Record<LeftTab, string> = { library: "Library", learn: "Learn", reference: "Reference" };

export function App() {
  const leftTab = useStore((s) => s.leftTab);
  const dialog = useStore((s) => s.dialog);
  const toast = useStore((s) => s.toast);
  const theme = useStore((s) => s.theme);
  const close = () => useStore.setState({ dialog: null });

  useEffect(() => {
    applyTheme(theme);
    if (theme !== "system") return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);

  return (
    // Wide screens fit the window and the panes scroll; narrow ones stack the panes and the page scrolls.
    <div className="flex min-h-full flex-col lg:h-full">
      <Header />
      <EngineBanner />
      <main className="flex flex-1 p-2 max-lg:flex-col max-lg:gap-2 lg:min-h-0 lg:[&>*]:flex-1">
        <Split
          id="side"
          axis="x"
          label="the side panel"
          fixed
          initial={320}
          // The workspace needs room for its two columns.
          min={[240, 568]}
          first={
            leftTab && (
              <Pane
                title={LEFT_TITLES[leftTab]}
                actions={
                  <IconButton label={`Close ${LEFT_TITLES[leftTab]}`} onClick={() => useStore.setState({ leftTab: null })}>
                    <X size={14} />
                  </IconButton>
                }
              >
                {leftTab === "library" && <LibraryPanel />}
                {leftTab === "learn" && <LearnPanel />}
                {leftTab === "reference" && <ReferencePanel />}
              </Pane>
            )
          }
          second={<PaneLayout panes={PANES} />}
        />
      </main>
      {dialog === "import" && <ImportDialog onClose={close} />}
      {dialog === "compare" && <CompareDialog onClose={close} />}
      {dialog === "builder" && <BuilderDialog onClose={close} />}
      {dialog === "settings" && <SettingsDialog onClose={close} />}
      {toast && (
        <div role="status" className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-ink px-3.5 py-2 text-[12.5px] font-medium text-bg shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
