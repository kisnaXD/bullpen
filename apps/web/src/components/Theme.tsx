import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { setTheme, useDark, useThemeChoice } from "../lib/theme.ts";

const CHOICES = [
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
  { id: "system", label: "Auto", icon: Monitor },
] as const;

/** The full choice, in the settings. */
export function ThemePicker() {
  const choice = useThemeChoice();
  return (
    <fieldset className="flex gap-1 p-1">
      <legend className="sr-only">Appearance</legend>
      {CHOICES.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={choice === id}
          onClick={() => setTheme(id)}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-ui py-1.5 text-muted text-xs hover:text-ink aria-pressed:bg-soft aria-pressed:font-medium aria-pressed:text-ink"
        >
          <Icon className="size-3.5" aria-hidden /> {label}
        </button>
      ))}
    </fieldset>
  );
}

/** One button, for the pages before the room. */
export function ThemeToggle({ className }: { className?: string }) {
  const dark = useDark();
  const Icon = dark ? Sun : Moon;
  const label = dark ? "Light mode" : "Dark mode";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={label}
      title={label}
      className={cn("p-2 text-muted hover:text-ink", className)}
    >
      <Icon className="size-5" aria-hidden />
    </button>
  );
}
