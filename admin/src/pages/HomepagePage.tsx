import { HOMEPAGE_DEFAULT, type Homepage, type HomepageMode } from "@hd/content-schema";
import { ButtonComponent, RadioButtonComponent } from "@syncfusion/ej2-react-buttons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/apiClient";
import { useStatus } from "../lib/status";

interface SingletonResponse<T> {
  key: string;
  data: T;
  version: number;
}

const queryKey = ["singletons", "homepage"] as const;
const SITE = import.meta.env.DEV ? "http://localhost:5173" : "https://harmadavtian.com";

const MODES: Array<{ mode: HomepageMode; label: string; detail: string }> = [
  {
    mode: "off",
    label: "Off: everyone sees the current homepage",
    detail: "The project list with the Universe and Tech Progression cards above it.",
  },
  {
    mode: "all",
    label: "Alternate for everyone",
    detail:
      "Every desktop visitor lands on the page that leads with the universe, with a small link to the project list. Compare against the weeks before it was turned on.",
  },
  {
    mode: "split",
    label: "Split 50/50",
    detail:
      "Each new desktop visitor is given one of the two at random and keeps it on later visits. Compare the two in PostHog by the home_variant property on each event.",
  },
];

/**
 * HD-26: which homepage visitors see. A setting like any other content: it
 * is saved to the draft and reaches the site when published, so it has a
 * history and can be rolled back with the rest.
 */
export function HomepagePage() {
  const stored = useQuery({
    queryKey,
    queryFn: async () => {
      try {
        return await api.get<SingletonResponse<Homepage>>("/api/v2/admin/singletons/homepage");
      } catch (error) {
        // Never saved yet: the site treats that as off.
        if (error instanceof ApiError && error.status === 404) {
          return { key: "homepage", data: HOMEPAGE_DEFAULT, version: 0 } satisfies SingletonResponse<Homepage>;
        }
        throw error;
      }
    },
  });

  if (stored.isLoading) return <p className="admin-status">Loading…</p>;
  if (stored.isError || !stored.data) return <p className="admin-error">Could not load the homepage setting.</p>;
  return <HomepageEditor key={stored.data.version} stored={stored.data} />;
}

function HomepageEditor({ stored }: { stored: SingletonResponse<Homepage> }) {
  const queryClient = useQueryClient();
  const status = useStatus();
  const [mode, setMode] = useState<HomepageMode>(stored.data.mode);

  const save = useMutation({
    mutationFn: (data: Homepage) =>
      api.put<SingletonResponse<Homepage>>("/api/v2/admin/singletons/homepage", { data, version: stored.version }),
    onSuccess: () => {
      status.success("Saved. Publish to change what visitors see.");
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => status.error(error, "Could not save the homepage setting."),
  });

  return (
    <>
      <div className="admin-page-header">
        <div>
          <h1>Homepage</h1>
          <p>
            Which homepage visitors see. Phones always get the current homepage and are left out of the test. Saving
            changes the draft; <Link to="/releases">publish</Link> to put it live.
          </p>
        </div>
      </div>

      <section className="admin-card" style={{ marginBottom: 16 }}>
        <div className="admin-card__label">Show</div>
        <div style={{ display: "grid", gap: 14, marginTop: 10 }}>
          {MODES.map((option) => (
            <div key={option.mode}>
              <RadioButtonComponent
                name="homepage-mode"
                value={option.mode}
                label={option.label}
                checked={mode === option.mode}
                change={() => setMode(option.mode)}
              />
              <p className="admin-status" style={{ margin: "4px 0 0 28px" }}>
                {option.detail}
              </p>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 18 }}>
          <ButtonComponent
            isPrimary
            disabled={mode === stored.data.mode || save.isPending}
            onClick={() => save.mutate({ mode })}
          >
            {save.isPending ? "Saving…" : "Save"}
          </ButtonComponent>
        </div>
      </section>

      <section className="admin-card">
        <div className="admin-card__label">Look at either page</div>
        <p className="admin-status" style={{ margin: "6px 0 0" }}>
          These open the site showing that homepage for the rest of the tab, whatever the setting, and on any device.
          They don&apos;t count as being in the test. <code>?home=off</code> returns the tab to normal.
        </p>
        <p style={{ margin: "10px 0 0", display: "flex", gap: 18, flexWrap: "wrap" }}>
          <a href={`${SITE}/?home=3duniverse`} target="_blank" rel="noreferrer">
            3D universe homepage
          </a>
          <a href={`${SITE}/?home=current`} target="_blank" rel="noreferrer">
            Current homepage
          </a>
        </p>
      </section>
    </>
  );
}
