import { LIST_FX, type ListFxKey } from "../lib/listPhysics";

/**
 * Temporary, dev only: a dropdown in the corner to switch the list physics
 * trials on and off. Removed once the keepers are chosen.
 */
export function ListFxPicker({
  fx,
  onChange,
}: {
  fx: readonly ListFxKey[];
  onChange: (next: ListFxKey[]) => void;
}) {
  if (!import.meta.env.DEV) return null;
  const toggle = (key: ListFxKey) =>
    onChange(LIST_FX.map((f) => f.key).filter((k) => (k === key ? !fx.includes(k) : fx.includes(k))));
  return (
    <details className="list-fx-picker">
      <summary>
        List effects <span className="list-fx-picker__count">{fx.length}</span>
      </summary>
      <div className="list-fx-picker__panel">
        {LIST_FX.map((f) => (
          <label key={f.key} className="list-fx-picker__option">
            <input type="checkbox" checked={fx.includes(f.key)} onChange={() => toggle(f.key)} />
            <span>
              <strong>{f.label}</strong>
              <small>{f.note}</small>
            </span>
          </label>
        ))}
        <div className="list-fx-picker__actions">
          <button type="button" onClick={() => onChange(LIST_FX.map((f) => f.key))}>
            All on
          </button>
          <button type="button" onClick={() => onChange([])}>
            All off
          </button>
        </div>
      </div>
    </details>
  );
}
