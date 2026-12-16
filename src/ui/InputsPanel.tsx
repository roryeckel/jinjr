/** Everything the template receives: the conversation, tools, and variables. */
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, GripVertical, Plus, Trash2 } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { SAMPLE_DOCUMENT, SAMPLE_TOOL_CALL, SCENARIOS, WEATHER_TOOL } from "../core/analyze/scenarios";
import { ALWAYS_PASSED, defaultText, KNOWN_VARIABLES, UNDEFINED_NOTE, unsetControls, type UnsetControls } from "../core/analyze/variables";
import { nextToolMessage, scenarioPatch } from "../core/examples";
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
const SAMPLE_TOOL_CALLS = [SAMPLE_TOOL_CALL];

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

// Which card is which survives edits and moves, so a card's own state (an unfinished JSON edit, an open
// row) stays with its message. Messages are plain data in the store, so the ids live beside them.
const messageIds = new WeakMap<object, number>();
let lastMessageId = 0;
function keyOf(message: Message, index: number): string {
  if (typeof message !== "object" || message === null) return `i${index}`;
  let id = messageIds.get(message);
  if (id === undefined) messageIds.set(message, (id = ++lastMessageId));
  return `m${id}`;
}
/** An edit replaces the message object; the new one is the same card. */
function sameCard(from: Message, to: Message) {
  if (typeof from === "object" && from !== null && typeof to === "object" && to !== null) {
    const id = messageIds.get(from);
    if (id !== undefined) messageIds.set(to, id);
  }
}
/** After a change that replaced messages where they stand, such as parsing their tool-call arguments: each card stays with its message. */
export function keepCards(before: Message[], after: Message[]) {
  after.forEach((message, index) => {
    if (index < before.length && message !== before[index]) sameCard(before[index], message);
  });
}

function MessageCard({ message, index, count, grip }: { message: Message; index: number; count: number; grip: ReactNode }) {
  const patchWs = useStore((s) => s.patchWs);
  const [open, setOpen] = useState(false);
  const update = (next: Message | null, moveTo?: number) => {
    const messages = [...useStore.getState().ws.messages];
    if (moveTo !== undefined) {
      const [item] = messages.splice(index, 1);
      messages.splice(moveTo, 0, item);
    } else if (next) {
      sameCard(messages[index], next);
      messages[index] = next;
    } else messages.splice(index, 1);
    patchWs({ messages });
  };
  const isText = typeof message.content === "string" || message.content === undefined || message.content === null;
  const extras = Object.keys(message).filter((key) => key !== "role" && key !== "content");
  const available = Object.keys(EXTRA_FIELDS).filter((key) => !(key in message));
  const custom = !ROLES.includes(message.role);

  return (
    <div className={cx("rounded-lg border border-line bg-panel", `border-l-[3px]`)} style={{ borderLeftColor: `var(--turn-${index % 6})` }}>
      <div className="flex items-center gap-1.5 px-2 pt-1.5">
        {grip}
        <span
          title={`Message ${index}`}
          className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-[10.5px] leading-none font-semibold text-ink tabular-nums"
          style={{ backgroundColor: `var(--turn-${index % 6})` }}
        >
          {index}
        </span>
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
        <div className="-mr-1.5 ml-auto flex items-center">
          <IconButton label={open ? "Hide the fields to add" : "Add fields"} aria-expanded={open} onClick={() => setOpen(!open)}>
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
            className={cx(textareaClass, "block !font-sans !text-[12.5px]")}
            rows={Math.min(8, Math.max(1, String(message.content ?? "").split("\n").length))}
            placeholder={message.content === undefined ? "(no content key)" : "Message text"}
            value={String(message.content ?? "")}
            onChange={(event) => update({ ...message, content: event.target.value })}
          />
        ) : (
          <JsonArea label={`Content parts of message ${index}`} value={message.content} onChange={(content) => update({ ...message, content })} rows={4} />
        )}
        {(open || extras.length > 0) && (
          <div className="mt-1.5 space-y-1.5 border-t border-line pt-1.5">
            {open && <div className="flex flex-wrap items-center gap-1">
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
            </div>}
            {/* A field that is set is always shown: hidden, it still changes the render. */}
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
                    className={cx(textareaClass, "block")}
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
    // A tool message answers the next call of the last assistant turn.
    const message: Message = role === "tool" ? nextToolMessage(messages) : { role, content: "" };
    patchWs({ messages: [...messages, message] });
  };
  const last = messages[messages.length - 1]?.role;

  // Dragging a card by its grip. `slot` is the gap it would land in: 0 is above the first card.
  const list = useRef<HTMLDivElement>(null);
  const active = useRef<{ pointer: number; from: number; startY: number; moved: boolean } | null>(null);
  const pointerY = useRef(0);
  const [drag, setDrag] = useState<{ from: number; slot: number } | null>(null);
  const dragging = drag !== null;
  const slotAt = (y: number) => {
    let slot = 0;
    for (const card of list.current?.querySelectorAll("[data-message-card]") ?? []) {
      const box = card.getBoundingClientRect();
      if (y < box.top + box.height / 2) break;
      slot++;
    }
    return slot;
  };
  const stop = () => {
    active.current = null;
    setDrag(null);
  };
  // The list changing under a drag (a message deleted, inputs replaced) makes the grabbed index mean something else.
  useEffect(() => {
    if (active.current) stop();
  }, [messages]);
  // Escape cancels; while the pointer rests near an edge, the pane keeps scrolling toward the rest of the list.
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && stop();
    window.addEventListener("keydown", onKey);
    let frame = requestAnimationFrame(function tick() {
      const scroller = list.current?.parentElement;
      const y = pointerY.current;
      if (scroller) {
        // A press that has not moved is not yet a drag: a grip held near an edge must not scroll the list away.
        const box = scroller.getBoundingClientRect();
        const step = !active.current?.moved ? 0 : y < box.top + 28 ? -12 : y > box.bottom - 28 ? 12 : 0;
        scroller.scrollTop += step;
      }
      // The cards also move under a still pointer (the wheel, the scroll above), so the gap is found every frame.
      const slot = slotAt(y);
      setDrag((current) => (current && current.slot !== slot ? { ...current, slot } : current));
      frame = requestAnimationFrame(tick);
    });
    return () => {
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(frame);
    };
  }, [dragging]);
  const grip = (index: number) => (
    <IconButton
      label="Drag to reorder"
      // Keyboard users reorder with Move up and Move down.
      tabIndex={-1}
      className="-ml-1.5 cursor-grab touch-none active:cursor-grabbing"
      onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
        // One drag at a time: a second finger does not take over the first.
        if (event.button !== 0 || active.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        active.current = { pointer: event.pointerId, from: index, startY: event.clientY, moved: false };
        pointerY.current = event.clientY;
        setDrag({ from: index, slot: index });
      }}
      onPointerMove={(event: PointerEvent<HTMLButtonElement>) => {
        if (active.current?.pointer !== event.pointerId) return;
        pointerY.current = event.clientY;
        if (Math.abs(event.clientY - active.current.startY) > 4) active.current.moved = true;
        const slot = slotAt(event.clientY);
        setDrag((current) => (current && current.slot !== slot ? { ...current, slot } : current));
      }}
      onPointerUp={(event: PointerEvent<HTMLButtonElement>) => {
        const start = active.current;
        if (start?.pointer !== event.pointerId) return;
        stop();
        // A click on the grip that never moved is not a drop.
        if (!start.moved) return;
        // Read the pointer here, not the last drawn slot: a quick release can outrun the last move.
        const slot = slotAt(event.clientY);
        const to = slot > start.from ? slot - 1 : slot;
        if (to === start.from) return;
        const next = [...useStore.getState().ws.messages];
        const [item] = next.splice(start.from, 1);
        next.splice(to, 0, item);
        patchWs({ messages: next });
      }}
      onPointerCancel={(event: PointerEvent<HTMLButtonElement>) => active.current?.pointer === event.pointerId && stop()}
      onLostPointerCapture={(event: PointerEvent<HTMLButtonElement>) => active.current?.pointer === event.pointerId && stop()}
    >
      <GripVertical size={13} />
    </IconButton>
  );
  // No line where dropping would leave the card in place.
  const mark = drag && drag.slot !== drag.from && drag.slot !== drag.from + 1 ? drag.slot : -1;
  const line = (edge: string) => <div data-testid="drop-line" className={cx("pointer-events-none absolute inset-x-0 h-0.5 rounded bg-accent", edge)} />;

  return (
    <div ref={list} className={cx("space-y-2 p-2.5", drag && "select-none")}>
      {messages.map((message, i) => (
        <div key={keyOf(message, i)} data-message-card className={cx("relative", drag?.from === i && "opacity-50")}>
          {mark === i && line("-top-[5px]")}
          <MessageCard message={message} index={i} count={messages.length} grip={grip(i)} />
          {mark === messages.length && i === messages.length - 1 && line("-bottom-[5px]")}
        </div>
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
            onChange={(on) => patchWs({ documents: on ? [SAMPLE_DOCUMENT] : null })}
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
  const value = useStore((s) => (Object.hasOwn(s.ws.vars, name) ? s.ws.vars[name] : undefined));
  const template = useStore((s) => s.ws.template);
  const patchWs = useStore((s) => s.patchWs);
  const known = KNOWN_VARIABLES[name];
  const isSet = value !== undefined;
  // What the template used instead, when it is not set.
  const fallback = useStore((s) => (!isSet && Object.hasOwn(s.defaults, name) ? s.defaults[name] : undefined));
  const fallbackText = fallback && defaultText(fallback);
  const shown = isSet ? value : fallback?.value;
  const kind = typeof value === "boolean" ? "boolean" : typeof value === "string" ? "string" : "json";
  const controls: UnsetControls = isSet ? { toggle: kind === "boolean" } : unsetControls(name, template, fallback);
  const setValue = (next: unknown) => {
    const vars = { ...useStore.getState().ws.vars };
    if (next === undefined) delete vars[name];
    else vars[name] = next;
    patchWs({ vars });
  };
  return (
    <div className="rounded-lg border border-line p-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <code className="font-mono text-[12px] font-semibold">{name}</code>
        {!used && <Badge title="The template does not read this variable">unused</Badge>}
        {!isSet &&
          (fallback ? (
            <Badge title={`The template used its own value for this in the current render${fallbackText ? "" : "; it has no single value to show"}`}>
              <span className="whitespace-pre-wrap">not set · template default{fallbackText ? `: ${fallbackText}` : ""}</span>
            </Badge>
          ) : (
            <Badge tone="warn" title={UNDEFINED_NOTE}>not set</Badge>
          ))}
        <div className="ml-auto flex items-center gap-1">
          {controls.toggle &&
            ["true", "false"].map((option) => (
              <Button
                key={option}
                size="sm"
                active={String(value) === option}
                className={cx(!isSet && shown === (option === "true") && "!border-dashed !border-accent")}
                title={!isSet && shown === (option === "true") ? "In effect: the template's default" : undefined}
                onClick={() => setValue(option === "true")}
              >
                {option}
              </Button>
            ))}
          {controls.set && (
            <Button size="sm" onClick={() => setValue(controls.set!.value)}>
              Set
            </Button>
          )}
          {isSet && (
            <IconButton label={`Unset ${name}`} onClick={() => setValue(undefined)}>
              <Trash2 size={12} />
            </IconButton>
          )}
        </div>
      </div>
      {known && <p className="mt-0.5 text-[11.5px] text-muted">{known.description}</p>}
      {isSet && kind === "string" && (
        // Not an input: that drops line breaks, which a template's own default may have.
        <textarea
          aria-label={name}
          className={cx(textareaClass, "mt-1.5 block font-mono")}
          rows={Math.min(8, (value as string).split("\n").length)}
          value={value as string}
          onChange={(event) => setValue(event.target.value)}
        />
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
                    patchWs(scenarioPatch(scenario, useStore.getState().ws.vars));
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
