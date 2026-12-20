import { useStore, type Theme } from "../../state/store";
import { Button, cx, Dialog, inputClass } from "../kit";
import { usePaneReset } from "../PaneLayout";

export function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

function Secret({ label, value, onChange, placeholder, note }: { label: string; value: string; onChange(v: string): void; placeholder: string; note: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] font-semibold">{label}</span>
      <div className="flex gap-1.5">
        <input type="password" autoComplete="off" className={cx(inputClass, "font-mono")} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value.trim())} />
        {value && <Button onClick={() => onChange("")}>Remove</Button>}
      </div>
      <span className="mt-1 block text-[11.5px] text-muted">{note}</span>
    </label>
  );
}

export function SettingsDialog({ onClose }: { onClose(): void }) {
  const theme = useStore((s) => s.theme);
  const hfToken = useStore((s) => s.hfToken);
  const openRouterKey = useStore((s) => s.openRouterKey);
  const setSetting = useStore((s) => s.setSetting);
  const resetPanes = usePaneReset();
  return (
    <Dialog title="Settings" onClose={onClose}>
      <div className="space-y-4">
        <div>
          <span className="mb-1 block text-[12px] font-semibold">Theme</span>
          <div className="flex gap-1">
            {(["system", "light", "dark"] as const).map((option) => (
              <Button key={option} active={theme === option} onClick={() => { setSetting("theme", option); applyTheme(option); }}>
                {option[0].toUpperCase() + option.slice(1)}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-[12px] font-semibold">Layout</span>
          <Button disabled={!resetPanes} onClick={() => resetPanes?.()}>Reset the layout</Button>
          <span className="mt-1 block text-[11.5px] text-muted">
            {resetPanes
              ? "Puts all four panes back where they started. Dividers that are still there keep their sizes: double-click one to put it back."
              : "The panes are where they started. On a wide screen, drag one by its header to move it."}
          </span>
        </div>
        <Secret
          label="Hugging Face token"
          value={hfToken}
          onChange={(v) => setSetting("hfToken", v)}
          placeholder="hf_…"
          note="Only needed for private repos and for tokenizer files of gated models. A read-only token is enough, once its account has accepted the model's terms on Hugging Face. Sent only to huggingface.co."
        />
        <Secret
          label="OpenRouter API key"
          value={openRouterKey}
          onChange={(v) => setSetting("openRouterKey", v)}
          placeholder="sk-or-…"
          note="Used by the Run tab to call models. Sent only to openrouter.ai."
        />
        <p className="rounded-md bg-sunken px-2.5 py-2 text-[11.5px] text-muted">
          jinjr has no server. Templates, conversations and keys stay in this browser's storage; a share link carries the template and inputs inside the link itself, never your keys.
        </p>
        <p className="text-right font-mono text-[11px] text-faint">jinjr v{__APP_VERSION__}</p>
      </div>
    </Dialog>
  );
}
