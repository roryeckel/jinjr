/** Everything the template receives: the conversation, tools, and variables. */
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SCENARIOS, WEATHER_TOOL } from "../core/analyze/scenarios";
import { ALWAYS_PASSED, KNOWN_VARIABLES, variableKind } from "../core/analyze/variables";
import { buildContext, type Message } from "../core/workspace";
import { useStore } from "../state/store";
import { Badge, Button, cx, IconButton, inputClass, Menu, MenuItem, Pane, Tabs, textareaClass, Toggle } from "./kit";

type InputTab = "messages" | "tools" | "variables" | "json";

const ROLES = ["system", "user", "assistant", "tool", "developer"];
const EXTRA_FIELDS: Record<string, { label: string; hint: string; json?: boolean }> = {
  reasoning_content: { label: "reasoning_content", hint: "The model's thinking for this turn." },
  tool_calls: { label: "tool_calls", hint: "Function calls made by the assistant (JSON list).", json: true },
  tool_call_id: { label: "tool_call_id", hint: "Which call this tool message answers." },
  name: { label: "name", hint: "Tool or speaker name." },
};
const SAMPLE_TOOL_CALLS = [{ id: "call_1", type: "function", function: { name: "get_weather", arguments: { city: "Lisbon" } } }];

/** A text area holding JSON that only reports a value upward when it parses. */
function JsonArea({
  value,
  onChange,
  rows = 6,
  label,
}: {
  value: unknown;
  onChange(value: unknown): void;
  rows?: number;
  label: string;
}) {
  const formatted = useMemo(() => JSON.stringify(value, null, 2) ?? "", [value]);
  const [text, setText] = useState(formatted);
  const [error, setError] = useState<string | null>(null);
  // Follow outside changes, but never fight what the person is typing.
  useEffect(() => {
    setText((current) => {
      try {
        if (JSON.stringify(JSON.parse(current)) === JSON.stringify(value)) return current;
      } catch {
        return current;
      }
      return formatted;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formatted]);
  return (
    <div>
      <textarea
        aria-label={label}
        className={cx(textareaClass, error && "!border-accent")}
        rows={rows}
        spellCheck={false}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          try {
            onChange(JSON.parse(event.target.value));
            setError(null);
          } catch (err) {
            setError((err as Error).message);
          }
        }}
        onBlur={() => !error && setText(formatted)}
      />
      {error && <p className="mt-0.5 text-[11px] text-accent">Not valid JSON yet: {error}</p>}
    </div>
  );
}

function MessageCard({ message, index, count }: { message: Message; index: number; count: number }) {
  const patchWs = useStore((s) => s.patchWs);
  const [open, setOpen] = useState(false);
  const update = (next: Message | null, moveTo?: number) => {
    const messages = [...useStore.getState().ws.messages];
    if (moveTo !== undefined) {
      const [item] = messages.splice(index, 1);
      messages.splice(moveTo, 0, item);
    } else if (next) messages[index] = next;
    else messages.splice(index, 1);
    patchWs({ messages });
  };
  const isText = typeof message.content === "string" || message.content === undefined || message.content === null;
  const extras = Object.keys(message).filter((key) => key !== "role" && key !== "content");
  const available = Object.keys(EXTRA_FIELDS).filter((key) => !(key in message));
  const custom = !ROLES.includes(message.role);

  return (
    <div className={cx("rounded-lg border border-line bg-panel", `border-l-[3px]`)} style={{ borderLeftColor: `var(--turn-${index % 6})` }}>
      <div className="flex items-center gap-1 px-2 pt-1.5">
        <span className="w-4 text-center text-[10.5px] font-semibold text-faint">{index}</span>
        <select
          aria-label={`Role of message ${index}`}
          className="h-6 rounded-md border border-line bg-panel px-1 text-[12px] font-semibold"
          value={custom ? "__custom" : message.role}
          onChange={(event) => update({ ...message, role: event.target.value === "__custom" ? "" : event.target.value })}
        >
          {ROLES.map((role) => (
            <option key={role}>{role}</option>
          ))}
          <option value="__custom">other…</option>
        </select>
        {custom && (
          <input
            aria-label="Custom role"
            className={cx(inputClass, "!h-6 !w-28")}
            placeholder="role"
            value={message.role}
            onChange={(event) => update({ ...message, role: event.target.value })}
          />
        )}
        {extras.map((key) => (
          <Badge key={key} tone="info">{key}</Badge>
        ))}
        <div className="ml-auto flex items-center">
          <IconButton label={open ? "Hide extra fields" : "Extra fields"} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </IconButton>
          <IconButton label="Move up" disabled={index === 0} onClick={() => update(null, index - 1)}>
            <ArrowUp size={13} />
          </IconButton>
          <IconButton label="Move down" disabled={index === count - 1} onClick={() => update(null, index + 1)}>
            <ArrowDown size={13} />
          </IconButton>
          <IconButton label="Delete message" onClick={() => update(null)}>
            <Trash2 size={13} />
          </IconButton>
        </div>
      </div>
      <div className="p-2 pt-1.5">
        {isText ? (
          <textarea
            aria-label={`Content of message ${index}`}
            className={cx(textareaClass, "!font-sans !text-[12.5px]")}
            rows={Math.min(8, Math.max(1, String(message.content ?? "").split("\n").length))}
            placeholder={message.content === undefined ? "(no content key)" : "Message text"}
            value={String(message.content ?? "")}
            onChange={(event) => update({ ...message, content: event.target.value })}
          />
        ) : (
          <JsonArea label={`Content parts of message ${index}`} value={message.content} onChange={(content) => update({ ...message, content })} rows={4} />
        )}
        {open && (
          <div className="mt-1.5 space-y-1.5 border-t border-line pt-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="sm"
                onClick={() =>
                  update({
                    ...message,
                    content: isText ? [{ type: "text", text: String(message.content ?? "") }] : (message.content as { text?: string }[]).map((p) => p?.text ?? "").join(""),
                  })
                }
              >
                {isText ? "Content as parts" : "Content as text"}
              </Button>
              {available.map((key) => (
                <Button
                  key={key}
                  size="sm"
                  title={EXTRA_FIELDS[key].hint}
                  onClick={() => update({ ...message, [key]: key === "tool_calls" ? SAMPLE_TOOL_CALLS : "" })}
                >
                  <Plus size={11} /> {key}
                </Button>
              ))}
            </div>
            {extras.map((key) => (
              <div key={key}>
                <div className="mb-0.5 flex items-center gap-1 text-[11px] text-muted">
                  <code className="font-mono">{key}</code>
                  <IconButton
                    label={`Remove ${key}`}
                    onClick={() => {
                      const { [key]: _removed, ...rest } = message;
                      update(rest as Message);
                    }}
                  >
                    <Trash2 size={11} />
                  </IconButton>
                </div>
                {typeof message[key] === "string" && !EXTRA_FIELDS[key]?.json ? (
                  <textarea
                    aria-label={key}
                    className={textareaClass}
                    rows={2}
                    value={message[key] as string}
                    onChange={(event) => update({ ...message, [key]: event.target.value })}
                  />
                ) : (
                  <JsonArea label={key} value={message[key]} onChange={(value) => update({ ...message, [key]: value })} rows={5} />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function MessagesTab() {
  const messages = useStore((s) => s.ws.messages);
  const patchWs = useStore((s) => s.patchWs);
  const add = (role: string) => {
    const message: Message =
      role === "tool" ? { role, tool_call_id: "call_1", name: "get_weather", content: "" } : { role, content: "" };
    patchWs({ messages: [...messages, message] });
  };
  const last = messages[messages.length - 1]?.role;
  return (
    <div className="space-y-2 p-2.5">
      {messages.map((message, i) => (
        <MessageCard key={i} message={message} index={i} count={messages.length} />
      ))}
      {!messages.length && <p className="px-1 text-muted">No messages. Templates usually expect at least one.</p>}
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-[11.5px] text-muted">Add</span>
        {ROLES.slice(0, 4).map((role) => (
          <Button key={role} size="sm" variant={role === (last === "user" ? "assistant" : "user") ? "default" : "ghost"} onClick={() => add(role)}>
            <Plus size={11} /> {role}
          </Button>
        ))}
      </div>
    </div>
  );
}

function ToolsTab() {
  const tools = useStore((s) => s.ws.tools);
  const documents = useStore((s) => s.ws.documents);
  const patchWs = useStore((s) => s.patchWs);
  return (
    <div className="space-y-4 p-2.5">
      <div>
        <div className="mb-1.5 flex items-center gap-2">
          <Toggle checked={tools !== null} onChange={(on) => patchWs({ tools: on ? [WEATHER_TOOL] : null })} label={<span className="font-semibold text-ink">Pass tools</span>} />
          <span className="text-[11.5px] text-muted">
            {tools === null ? "Off: the template sees tools as None." : `${tools.length} function schema${tools.length === 1 ? "" : "s"}`}
          </span>
        </div>
        {tools !== null && <JsonArea label="Tools" value={tools} onChange={(v) => Array.isArray(v) && patchWs({ tools: v })} rows={14} />}
      </div>
      <div>
        <div className="mb-1.5 flex items-center gap-2">
          <Toggle
            checked={documents !== null}
            onChange={(on) => patchWs({ documents: on ? [{ title: "Lisbon forecast", text: "Clear skies all week in Lisbon." }] : null })}
            label={<span className="font-semibold text-ink">Pass documents</span>}
          />
          <span className="text-[11.5px] text-muted">For retrieval-augmented templates.</span>
        </div>
        {documents !== null && <JsonArea label="Documents" value={documents} onChange={(v) => Array.isArray(v) && patchWs({ documents: v })} rows={6} />}
      </div>
    </div>
  );
}

function VariableRow({ name, used }: { name: string; used: boolean }) {
  const value = useStore((s) => s.ws.vars[name]);
  const template = useStore((s) => s.ws.template);
  const patchWs = useStore((s) => s.patchWs);
  const known = KNOWN_VARIABLES[name];
  const isSet = value !== undefined;
  const kind = typeof value === "boolean" ? "boolean" : typeof value === "string" ? "string" : isSet ? "json" : variableKind(name, template);
  const setValue = (next: unknown) => {
    const vars = { ...useStore.getState().ws.vars };
    if (next === undefined) delete vars[name];
    else vars[name] = next;
    patchWs({ vars });
  };
  return (
    <div className="rounded-lg border border-line p-2">
      <div className="flex items-center gap-2">
        <code className="font-mono text-[12px] font-semibold">{name}</code>
        {!used && <Badge title="The template does not read this variable">unused</Badge>}
        {!isSet && <Badge tone="warn" title="Undefined: false in an if, empty when printed">not set</Badge>}
        <div className="ml-auto flex items-center gap-1">
          {kind === "boolean" ? (
            ["true", "false"].map((option) => (
              <Button key={option} size="sm" active={String(value) === option} onClick={() => setValue(option === "true")}>
                {option}
              </Button>
            ))
          ) : !isSet ? (
            <Button size="sm" onClick={() => setValue(known?.example ?? (kind === "string" ? "" : null))}>
              Set
            </Button>
          ) : null}
          {isSet && (
            <IconButton label={`Unset ${name}`} onClick={() => setValue(undefined)}>
              <Trash2 size={12} />
            </IconButton>
          )}
        </div>
      </div>
      {known && <p className="mt-0.5 text-[11.5px] text-muted">{known.description}</p>}
      {isSet && kind === "string" && (
        <input aria-label={name} className={cx(inputClass, "mt-1.5 font-mono")} value={value as string} onChange={(event) => setValue(event.target.value)} />
      )}
      {isSet && kind === "json" && (
        <div className="mt-1.5">
          <JsonArea label={name} value={value} onChange={setValue} rows={2} />
        </div>
      )}
    </div>
  );
}

function VariablesTab() {
  const variables = useStore((s) => s.variables);
  const exact = useStore((s) => s.variablesExact);
  const vars = useStore((s) => s.ws.vars);
  const continueFinal = useStore((s) => s.ws.continueFinal);
  const patchWs = useStore((s) => s.patchWs);
  const [draft, setDraft] = useState("");
  const special = ["messages", "tools", "documents"];
  const read = variables.filter((name) => !special.includes(name));
  const names = [...new Set([...ALWAYS_PASSED.filter((n) => !special.includes(n)), ...read, ...Object.keys(vars)])];
  return (
    <div className="space-y-2 p-2.5">
      <p className="text-[11.5px] text-muted">
        Variables this template reads{exact ? "" : " (estimated: Python Jinja2 has not parsed this template yet)"}, plus the ones you set. transformers passes special tokens such as bos_token automatically; other names are keyword arguments to apply_chat_template.
      </p>
      {names.map((name) => (
        <VariableRow key={name} name={name} used={variables.includes(name)} />
      ))}
      <form
        className="flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          const name = draft.trim();
          if (/^[A-Za-z_]\w*$/.test(name) && !(name in vars)) patchWs({ vars: { ...vars, [name]: "" } });
          setDraft("");
        }}
      >
        <input aria-label="New variable name" className={cx(inputClass, "font-mono")} placeholder="another_variable" value={draft} onChange={(event) => setDraft(event.target.value)} />
        <Button type="submit" disabled={!/^[A-Za-z_]\w*$/.test(draft.trim())}>
          <Plus size={12} /> Add
        </Button>
      </form>
      <div className="rounded-lg border border-line p-2">
        <Toggle checked={continueFinal} onChange={(v) => patchWs({ continueFinal: v })} label={<code className="font-mono text-[12px] font-semibold text-ink">continue_final_message</code>} />
        <p className="mt-0.5 text-[11.5px] text-muted">
          Cut the prompt off right after the last message's text, so the model continues it instead of starting a new turn. Python engine only; cannot be combined with add_generation_prompt.
        </p>
      </div>
    </div>
  );
}

function JsonTab() {
  const ws = useStore((s) => s.ws);
  const patchWs = useStore((s) => s.patchWs);
  const context = useMemo(() => buildContext(ws), [ws]);
  return (
    <div className="p-2.5">
      <p className="mb-1.5 text-[11.5px] text-muted">The exact data passed to the template. Edits here update the other tabs.</p>
      <JsonArea
        label="Template inputs as JSON"
        value={context}
        rows={24}
        onChange={(value) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return;
          const { messages, tools, documents, ...vars } = value as Record<string, unknown>;
          patchWs({
            messages: Array.isArray(messages) ? (messages as Message[]) : [],
            tools: Array.isArray(tools) ? tools : null,
            documents: Array.isArray(documents) ? documents : null,
            vars,
          });
        }}
      />
    </div>
  );
}

export function InputsPanel() {
  const [tab, setTab] = useState<InputTab>("messages");
  const count = useStore((s) => s.ws.messages.length);
  const tools = useStore((s) => s.ws.tools);
  const patchWs = useStore((s) => s.patchWs);
  return (
    <Pane
      title="Inputs"
      actions={
        <>
          <Tabs<InputTab>
            value={tab}
            onChange={setTab}
            items={[
              { id: "messages", label: "Messages", badge: <Badge>{count}</Badge> },
              { id: "tools", label: "Tools", badge: tools ? <Badge tone="info">{tools.length}</Badge> : undefined },
              { id: "variables", label: "Variables" },
              { id: "json", label: "JSON" },
            ]}
          />
          <Menu label={<>Examples <ChevronDown size={12} /></>} align="right">
            {(close) =>
              SCENARIOS.map((scenario) => (
                <MenuItem
                  key={scenario.id}
                  hint={scenario.description}
                  onClick={() => {
                    const { messages, tools: t, documents, ...vars } = scenario.context;
                    const kept = Object.fromEntries(Object.entries(useStore.getState().ws.vars).filter(([k]) => k !== "add_generation_prompt"));
                    patchWs({
                      messages: messages as Message[],
                      tools: (t as unknown[] | undefined) ?? null,
                      documents: (documents as unknown[] | undefined) ?? null,
                      vars: { ...kept, ...vars },
                    });
                    close();
                  }}
                >
                  {scenario.title}
                </MenuItem>
              ))
            }
          </Menu>
        </>
      }
    >
      <div className="h-full overflow-auto" data-testid="inputs">
        {tab === "messages" && <MessagesTab />}
        {tab === "tools" && <ToolsTab />}
        {tab === "variables" && <VariablesTab />}
        {tab === "json" && <JsonTab />}
      </div>
    </Pane>
  );
}
