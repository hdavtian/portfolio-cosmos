import type { Experience } from "@hd/content-schema";
import { ButtonComponent, CheckBoxComponent } from "@syncfusion/ej2-react-buttons";
import { DropDownListComponent } from "@syncfusion/ej2-react-dropdowns";
import { ColorPickerComponent, TextBoxComponent, type ColorPickerEventArgs } from "@syncfusion/ej2-react-inputs";
import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ListEditor } from "../components/ListEditor";
import { MediaPicker } from "../components/MediaPicker";
import { SkillsUsedEditor } from "../components/SkillsUsedEditor";
import { useStatus } from "../lib/status";
import { fieldLabel } from "../lib/validationMessages";
import { ApiError } from "../lib/apiClient";
import {
  useCreateEntity,
  useEntity,
  useUpdateEntity,
  withoutMeta,
  type EntityRecord,
} from "../lib/entityApi";

const ENTITY = "experiences";

type Position = Experience["positions"][number];
type Project = Experience["projects"][number];
type JobMemory = Experience["jobMemories"][number];

const EMPTY: Experience = {
  slug: "",
  sortOrder: 0,
  company: "",
  navLabel: "",
  location: "",
  startDate: "",
  endDate: "",
  droneIntroText: "",
  positions: [{ title: "", responsibilities: [] }],
  projects: [],
  jobMemories: [],
  skillsUsed: [],
  includeOnResume: true,
};

// Where the color picker starts when a moon is first given its own color.
const DEFAULT_MOON_COLOR = "#8fb8ff";

// How a memory is drawn as it flies past the moon (D13/D14).
const MEMORY_STYLES = [
  { value: "plain", text: "Plain" },
  { value: "code", text: "Code" },
  { value: "handwritten", text: "Handwritten" },
];

// Lines are edited as text and stored as arrays. Blank entries are kept while
// typing (so Enter works) and dropped on save.
const toLines = (values: string[]) => values.join("\n");
const fromLines = (text: string) => text.split("\n");

const clean = (values: string[]) => values.map((value) => value.trim()).filter(Boolean);

/** Normalises the editable text back into the shape the API validates. */
const normalise = (draft: Experience): Experience => ({
  ...draft,
  // Blank means the job is current.
  endDate: draft.endDate?.trim() || undefined,
  positions: draft.positions.map((position) => ({
    ...position,
    startDate: position.startDate?.trim() || undefined,
    endDate: position.endDate?.trim() || undefined,
    responsibilities: clean(position.responsibilities),
  })),
  // Blank dates mean the whole job; a years box left empty is no years.
  skillsUsed: draft.skillsUsed.map((use) => ({
    ...use,
    from: use.from?.trim() || undefined,
    to: use.to?.trim() || undefined,
    years: use.years === undefined || Number.isNaN(use.years) ? undefined : use.years,
    when: use.when || undefined,
    style: use.style || undefined,
    highlightMatches: clean(use.highlightMatches ?? []),
  })),
});

/** Loads the record, then mounts an editor seeded from it. */
export function ExperienceDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const isNew = slug === "new";
  const existing = useEntity<Experience>(ENTITY, isNew ? undefined : slug);

  if (isNew) {
    return <ExperienceEditor key="new" initial={EMPTY} initialVersion={0} isNew />;
  }

  if (existing.isLoading) {
    return <p className="admin-status">Loading…</p>;
  }

  if (existing.isError || !existing.data) {
    return (
      <p className="admin-error">
        {existing.error instanceof ApiError ? existing.error.message : "Could not load this job."}
      </p>
    );
  }

  const record = existing.data as EntityRecord<Experience>;

  // Keyed by version: a background refetch of the same version cannot
  // overwrite edits in progress, while a newer saved version remounts cleanly.
  return (
    <ExperienceEditor
      key={`${record.slug}-${record.version}`}
      initial={withoutMeta(record)}
      initialVersion={record.version}
      updatedBy={record.updatedBy}
      isNew={false}
    />
  );
}

interface EditorProps {
  initial: Experience;
  initialVersion: number;
  updatedBy?: string;
  isNew: boolean;
}

function ExperienceEditor({ initial, initialVersion, updatedBy, isNew }: EditorProps) {
  const navigate = useNavigate();
  const create = useCreateEntity<Experience>(ENTITY);
  const update = useUpdateEntity<Experience>(ENTITY);
  const status = useStatus();

  const [draft, setDraft] = useState<Experience>(initial);
  const [version] = useState(initialVersion);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const saving = create.isPending || update.isPending;
  const set = <K extends keyof Experience>(key: K, value: Experience[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  /** Server messages for a nested section, e.g. every "positions.1.title". */
  const sectionErrors = (prefix: string) =>
    Object.entries(fieldErrors)
      .filter(([path]) => path === prefix || path.startsWith(`${prefix}.`))
      .map(([path, message]) => `${fieldLabel(path)} ${message}`);

  const handleError = (error: unknown) => {
    if (error instanceof ApiError) setFieldErrors(error.fieldErrors);
    status.error(error, "Could not save.");
  };

  const save = () => {
    setFieldErrors({});
    const content = normalise(draft);

    if (isNew) {
      create.mutate(content, {
        onSuccess: (record) => {
          status.success(`Created job "${record.company}". Publish to show it on the sites.`);
          navigate("/experiences");
        },
        onError: handleError,
      });
      return;
    }

    update.mutate(
      { slug: initial.slug, content, version },
      {
        onSuccess: (record) => {
          status.success(`Saved job "${record.company}". Publish to show changes on the sites.`);
          navigate("/experiences");
        },
        onError: handleError,
      },
    );
  };

  return (
    <>
      <div className="admin-page-header">
        <div>
          <h1>{isNew ? "New job" : draft.company || draft.slug}</h1>
          <p>
            {isNew
              ? "Nothing is saved until you press Save."
              : `Version ${version} · last saved by ${updatedBy ?? "unknown"} · changes go live only when published`}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <ButtonComponent cssClass="e-flat e-outline" onClick={() => navigate("/experiences")}>
            Back
          </ButtonComponent>
          <ButtonComponent cssClass="e-primary e-outline" disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </ButtonComponent>
        </div>
      </div>

      <section className="admin-card">
        <Field label="Company" error={fieldErrors.company}>
          <TextBoxComponent value={draft.company} input={(e: { value: string }) => set("company", e.value)} />
        </Field>
        <Field label="Slug" hint="Lowercase id used in links and by the cosmos moons" error={fieldErrors.slug}>
          <TextBoxComponent value={draft.slug} input={(e: { value: string }) => set("slug", e.value)} />
        </Field>
        <Field label="Short name" hint="Shown in navigation and on moon labels" error={fieldErrors.navLabel}>
          <TextBoxComponent value={draft.navLabel} input={(e: { value: string }) => set("navLabel", e.value)} />
        </Field>
        <Field label="Location" error={fieldErrors.location}>
          <TextBoxComponent value={draft.location} input={(e: { value: string }) => set("location", e.value)} />
        </Field>
        <Field label="Start date" hint="MM/YYYY" error={fieldErrors.startDate}>
          <TextBoxComponent value={draft.startDate} input={(e: { value: string }) => set("startDate", e.value)} />
        </Field>
        <Field label="End date" hint="MM/YYYY, or leave blank for a current job" error={fieldErrors.endDate}>
          <TextBoxComponent value={draft.endDate} input={(e: { value: string }) => set("endDate", e.value)} />
        </Field>
        <Field
          label="Resume"
          hint="Off leaves this job out of the resume download and the /resume page. The cosmos, the film and the moons still show it."
        >
          <CheckBoxComponent
            checked={draft.includeOnResume !== false}
            label="Include on resume"
            change={(args: { checked?: boolean }) => set("includeOnResume", Boolean(args.checked))}
          />
        </Field>
        <Field label="Intro text" hint="Read out by the drone in the cosmos" error={fieldErrors.droneIntroText}>
          <TextBoxComponent
            multiline
            value={draft.droneIntroText}
            input={(e: { value: string }) => set("droneIntroText", e.value)}
          />
        </Field>
        <Field
          label="Moon skin"
          hint="Image wrapped around this job's moon in the cosmos. Leave blank to use the job's portfolio screenshots."
          error={fieldErrors.moonSkin ?? fieldErrors["moonSkin.mediaId"]}
        >
          <MediaPicker
            value={draft.moonSkin?.mediaId}
            onChange={(mediaId) => set("moonSkin", { mediaId })}
            onClear={() => set("moonSkin", undefined)}
          />
        </Field>
        <Field
          label="Moon color"
          hint="Glow and polar color of the moon in the cosmos. Leave unticked to use the color of the job's portfolio core."
          error={fieldErrors.moonColor}
        >
          <CheckBoxComponent
            checked={draft.moonColor !== undefined}
            label="Give the moon its own color"
            change={(args: { checked?: boolean }) => set("moonColor", args.checked ? draft.moonColor ?? DEFAULT_MOON_COLOR : undefined)}
          />
          {draft.moonColor !== undefined ? (
            <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 10 }}>
              <ColorPickerComponent
                value={draft.moonColor}
                modeSwitcher={false}
                showButtons={false}
                change={(args: ColorPickerEventArgs) => set("moonColor", args.currentValue.hex.slice(0, 7))}
              />
              <span className="admin-status">{draft.moonColor}</span>
            </div>
          ) : null}
        </Field>
      </section>

      <ListEditor<Position>
        title="Positions"
        description="Roles held at this company, most recent first."
        items={draft.positions}
        onChange={(items) => set("positions", items)}
        createItem={() => ({ title: "", responsibilities: [] })}
        describeItem={(item, index) => item.title || `Position ${index + 1}`}
        addLabel="Add position"
        errors={sectionErrors("positions")}
        renderItem={(item, update) => (
          <>
            <Field label="Title">
              <TextBoxComponent value={item.title} input={(e: { value: string }) => update({ ...item, title: e.value })} />
            </Field>
            <Field label="Start date" hint="MM/YYYY — only needed when the job had several roles">
              <TextBoxComponent
                value={item.startDate ?? ""}
                input={(e: { value: string }) => update({ ...item, startDate: e.value })}
              />
            </Field>
            <Field label="End date" hint="MM/YYYY">
              <TextBoxComponent
                value={item.endDate ?? ""}
                input={(e: { value: string }) => update({ ...item, endDate: e.value })}
              />
            </Field>
            <Field label="Responsibilities" hint="One per line">
              <TextBoxComponent
                multiline
                value={toLines(item.responsibilities)}
                input={(e: { value: string }) => update({ ...item, responsibilities: fromLines(e.value) })}
              />
            </Field>
          </>
        )}
      />

      <ListEditor<Project>
        title="Projects"
        description="Highlighted projects from this job."
        items={draft.projects}
        onChange={(items) => set("projects", items)}
        createItem={() => ({ slug: "", title: "", summary: "" })}
        describeItem={(item, index) => item.title || `Project ${index + 1}`}
        addLabel="Add project"
        errors={sectionErrors("projects")}
        renderItem={(item, update) => (
          <>
            <Field label="Title">
              <TextBoxComponent value={item.title} input={(e: { value: string }) => update({ ...item, title: e.value })} />
            </Field>
            <Field label="Slug">
              <TextBoxComponent value={item.slug} input={(e: { value: string }) => update({ ...item, slug: e.value })} />
            </Field>
            <Field label="Summary">
              <TextBoxComponent
                multiline
                value={item.summary}
                input={(e: { value: string }) => update({ ...item, summary: e.value })}
              />
            </Field>
          </>
        )}
      />

      <ListEditor<JobMemory>
        title="Job memories"
        description="Short fragments the cosmos drone cycles through."
        items={draft.jobMemories}
        onChange={(items) => set("jobMemories", items)}
        createItem={() => ({ style: "plain", text: "" })}
        describeItem={(item, index) => item.text || `Memory ${index + 1}`}
        addLabel="Add memory"
        errors={sectionErrors("jobMemories")}
        renderItem={(item, update) => (
          <>
            <Field label="Style" hint="How it is drawn on the fly-by: plain text, a code box, or handwriting">
              <DropDownListComponent
                dataSource={MEMORY_STYLES}
                fields={{ text: "text", value: "value" }}
                value={item.style}
                change={(e: { value: string }) => update({ ...item, style: e.value as JobMemory["style"] })}
              />
            </Field>
            <Field label="Text">
              <TextBoxComponent value={item.text} input={(e: { value: string }) => update({ ...item, text: e.value })} />
            </Field>
          </>
        )}
      />

      <SkillsUsedEditor
        value={draft.skillsUsed}
        onChange={(uses) => set("skillsUsed", uses)}
        jobStart={draft.startDate}
        jobEnd={draft.endDate}
        errors={sectionErrors("skillsUsed")}
      />

    </>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="admin-form__row">
      <div className="admin-form__label">{label}</div>
      <div className="admin-form__control">
        {children}
        {error ? (
          <p className="admin-error" style={{ margin: "4px 0 0" }}>{error}</p>
        ) : hint ? (
          <p className="admin-status" style={{ margin: "4px 0 0" }}>{hint}</p>
        ) : null}
      </div>
    </div>
  );
}
