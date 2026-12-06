import { KNOCK_MODES, type KnockMode } from "../lib/listPhysics";

/** Temporary, dev only: pick what the fly-by ship knocks about in the list. */
export function KnockModePicker({ mode, onChange }: { mode: KnockMode; onChange: (mode: KnockMode) => void }) {
  if (!import.meta.env.DEV) return null;
  return (
    <label className="knock-mode-picker">
      Ship knocks
      <select value={mode} onChange={(event) => onChange(event.target.value as KnockMode)}>
        {KNOCK_MODES.map((option) => (
          <option key={option} value={option}>
            {option === "letters" ? "Letters" : option === "rows" ? "Rows" : "Off"}
          </option>
        ))}
      </select>
    </label>
  );
}
