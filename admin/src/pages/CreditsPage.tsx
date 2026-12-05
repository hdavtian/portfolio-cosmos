import type { Credit, CreditCategory } from "@hd/content-schema";
import { ButtonComponent } from "@syncfusion/ej2-react-buttons";
import {
  ColumnDirective,
  ColumnsDirective,
  Inject,
  Resize,
  RowDD,
  Selection,
  Toolbar,
  TreeGridComponent,
} from "@syncfusion/ej2-react-treegrid";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/apiClient";
import { confirmAction } from "../lib/confirm";
import { useAllEntities, withoutMeta, type EntityRecord } from "../lib/entityApi";
import { useStatus } from "../lib/status";

/*
 * The Credits page's content (HD-24), on one screen: categories as the tree's
 * top rows and their credits beneath. Dragging orders both, the same way the
 * Technologies tree does, and each drop saves immediately.
 */

const CATEGORIES = "creditCategories";
const CREDITS = "credits";
type CategoryRecord = EntityRecord<CreditCategory>;
type CreditRecord = EntityRecord<Credit>;

/** The categories offered when there are none yet, as the ticket lists them. */
const STARTING_CATEGORIES = ["Websites", "3D Models", "Images and Iconography", "Other"];
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, "-and-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// Rows carry a kind-prefixed id, since a category and a credit may share a slug.
type TreeRow = {
  id: string;
  parentId: string | null;
  kind: "Category" | "Credit";
  slug: string;
  name: string;
  link: string;
  image: string;
  count: number | null;
};

const TOOLBAR = ["Search", "ExpandAll", "CollapseAll"];
const SEARCH_SETTINGS = { fields: ["name", "slug", "link"] };
const SELECTION = { type: "Single" as const };

interface DropArgs {
  data?: TreeRow[];
  dropIndex?: number;
  dropPosition?: string;
  cancel?: boolean;
}

const bySortOrder = <T extends { sortOrder: number }>(items: T[]) => [...items].sort((a, b) => a.sortOrder - b.sortOrder);

export function CreditsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const status = useStatus();
  const categoryList = useAllEntities<CreditCategory>(CATEGORIES);
  const creditList = useAllEntities<Credit>(CREDITS);
  const gridRef = useRef<TreeGridComponent>(null);
  const [saving, setSaving] = useState(false);

  const categories = useMemo(() => bySortOrder((categoryList.items ?? []) as CategoryRecord[]), [categoryList.items]);
  const credits = useMemo(() => bySortOrder((creditList.items ?? []) as CreditRecord[]), [creditList.items]);

  const rows = useMemo<TreeRow[]>(() => {
    const out: TreeRow[] = [];
    for (const category of categories) {
      const inside = credits.filter((credit) => credit.categorySlug === category.slug);
      out.push({
        id: `category:${category.slug}`,
        parentId: null,
        kind: "Category",
        slug: category.slug,
        name: category.name,
        link: "",
        image: "",
        count: inside.length,
      });
      for (const credit of inside) {
        out.push({
          id: `credit:${credit.slug}`,
          parentId: `category:${category.slug}`,
          kind: "Credit",
          slug: credit.slug,
          name: credit.title,
          link: credit.url ?? "",
          image: credit.mediaId ? "Yes" : "",
          count: null,
        });
      }
    }
    return out;
  }, [categories, credits]);

  // A credit whose category was deleted elsewhere has no row; say so, since
  // publishing refuses it.
  const orphans = credits.filter((credit) => !categories.some((category) => category.slug === credit.categorySlug));

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: [CATEGORIES] }),
      queryClient.invalidateQueries({ queryKey: [CREDITS] }),
    ]);

  const run = (work: () => Promise<string>, failure: string) => {
    setSaving(true);
    void (async () => {
      try {
        status.success(await work());
      } catch (error) {
        status.error(error, failure);
      } finally {
        setSaving(false);
        void refresh();
      }
    })();
  };

  const addStartingCategories = () =>
    run(async () => {
      for (const [index, name] of STARTING_CATEGORIES.entries()) {
        await api.post(`/api/v2/admin/${CATEGORIES}`, { slug: slugOf(name), sortOrder: index, name });
      }
      return `Added ${STARTING_CATEGORIES.length} categories. Publish to show them on the site.`;
    }, "Could not add the categories.");

  const handleDrop = (args: DropArgs) => {
    // The move is saved, then the tree re-renders from saved data.
    args.cancel = true;
    if (gridRef.current?.searchSettings?.key) {
      status.failure("Clear the search before dragging: the tree must be in its saved order.");
      return;
    }
    const dragged = args.data?.[0];
    const target = gridRef.current?.getCurrentViewRecords()[args.dropIndex ?? -1] as TreeRow | undefined;
    if (!dragged || !target || dragged.id === target.id || saving) return;
    const after = args.dropPosition === "bottomSegment";

    if (dragged.kind === "Category") {
      if (target.kind !== "Category" || args.dropPosition === "middleSegment") {
        status.failure("Drop a category above or below another category.");
        return;
      }
      const order = categories.map((category) => category.slug).filter((slug) => slug !== dragged.slug);
      order.splice(order.indexOf(target.slug) + (after ? 1 : 0), 0, dragged.slug);
      run(async () => {
        await api.put(`/api/v2/admin/${CATEGORIES}/order`, { slugs: order });
        return `Moved the "${dragged.name}" category. Publish to show it on the site.`;
      }, "Could not move it.");
      return;
    }

    // A credit: onto a category row it goes to the end of that category; above
    // or below a credit it takes that place, in that credit's category.
    const record = credits.find((credit) => credit.slug === dragged.slug);
    if (!record) return;
    const categorySlug =
      target.kind === "Category" ? target.slug : (credits.find((credit) => credit.slug === target.slug)?.categorySlug ?? "");
    const lists = new Map(categories.map((category) => [category.slug, [] as string[]]));
    for (const credit of credits) {
      if (credit.slug !== record.slug) lists.get(credit.categorySlug)?.push(credit.slug);
    }
    const list = lists.get(categorySlug);
    if (!list) return;
    if (target.kind === "Category") list.push(record.slug);
    else list.splice(list.indexOf(target.slug) + (after ? 1 : 0), 0, record.slug);
    // Saved order runs category by category, so each credit's place within
    // its category is its place in this list.
    const order = categories.flatMap((category) => lists.get(category.slug) ?? []);
    const categoryName = categories.find((category) => category.slug === categorySlug)?.name ?? categorySlug;

    run(async () => {
      if (record.categorySlug !== categorySlug) {
        await api.put(`/api/v2/admin/${CREDITS}/${record.slug}`, {
          ...withoutMeta(record),
          categorySlug,
          version: record.version,
        });
      }
      await api.put(`/api/v2/admin/${CREDITS}/order`, { slugs: order });
      const where = record.categorySlug === categorySlug ? "within" : "to";
      return `Moved "${record.title}" ${where} "${categoryName}". Publish to show it on the site.`;
    }, "Could not move it.");
  };

  const confirmDelete = (row: TreeRow) => {
    if (row.kind === "Category" && (row.count ?? 0) > 0) {
      status.failure(`"${row.name}" has ${row.count} credit${row.count === 1 ? "" : "s"} in it. Move or delete those first.`);
      return;
    }
    const entity = row.kind === "Category" ? CATEGORIES : CREDITS;
    confirmAction({
      title: `Delete this ${row.kind === "Category" ? "category" : "credit"}?`,
      content: `"${row.name}" will be removed. The published site keeps showing it until the next publish.`,
      confirmText: "Delete",
      confirmClass: "e-danger e-outline",
      onConfirm: () =>
        run(async () => {
          await api.delete(`/api/v2/admin/${entity}/${row.slug}`);
          return `Deleted "${row.name}". Publish to remove it from the site.`;
        }, "Could not delete."),
    });
  };

  const latest = useRef({ confirmDelete });
  latest.current = { confirmDelete };

  const actionsTemplate = useMemo(
    () => (row: TreeRow) => (
      <div style={{ display: "flex", gap: 6 }}>
        {row.kind === "Category" ? (
          <ButtonComponent
            cssClass="e-small e-primary e-outline"
            onClick={() => navigate(`/${CREDITS}/new?categorySlug=${encodeURIComponent(row.slug)}`)}
          >
            Add credit
          </ButtonComponent>
        ) : null}
        <ButtonComponent
          cssClass="e-small e-flat e-outline"
          onClick={() => navigate(`/${row.kind === "Category" ? CATEGORIES : CREDITS}/${row.slug}`)}
        >
          Edit
        </ButtonComponent>
        <ButtonComponent cssClass="e-small e-danger e-outline" onClick={() => latest.current.confirmDelete(row)}>
          Delete
        </ButtonComponent>
      </div>
    ),
    [navigate],
  );

  const rowDataBound = (args: { data?: TreeRow; row?: Element }) => {
    if (args.data?.kind === "Category") args.row?.classList.add("admin-tree-heading");
  };

  const loading = categoryList.isLoading || creditList.isLoading;
  const loadError = categoryList.error ?? creditList.error;

  return (
    <>
      <div className="admin-page-header">
        <div>
          <h1>Credits</h1>
          <p>
            The Credits page on the main site: each category is a heading, with its credits listed beneath in this
            order. Drag a category above or below another to reorder the headings. Drag a credit above or below
            another to reorder it, or onto a category to move it to the end of that category. Each drop saves
            immediately.
          </p>
        </div>
        <ButtonComponent cssClass="e-primary e-outline" onClick={() => navigate(`/${CATEGORIES}/new`)}>
          Add category
        </ButtonComponent>
      </div>

      {loadError ? (
        <p className="admin-error">{loadError instanceof ApiError ? loadError.message : "Could not load the credits."}</p>
      ) : null}
      {orphans.length > 0 ? (
        <p className="admin-error">
          {orphans.length} credit{orphans.length === 1 ? " is" : "s are"} in a category that no longer exists (
          {orphans.map((credit) => credit.title).join(", ")}). Edit {orphans.length === 1 ? "it" : "them"} to choose a
          category; publishing is refused until then.
        </p>
      ) : null}

      <p className="admin-status">{saving ? "Saving…" : "Drag rows to reorder; each drop saves immediately."}</p>

      {loading ? <p className="admin-status">Loading…</p> : null}
      {!loading && !loadError && categories.length === 0 ? (
        <section className="admin-card">
          <p>No categories yet. Credits are listed under a category, so add those first.</p>
          <ButtonComponent cssClass="e-primary e-outline" disabled={saving} onClick={addStartingCategories}>
            Add the starting categories ({STARTING_CATEGORIES.join(", ")})
          </ButtonComponent>
        </section>
      ) : null}
      {categories.length > 0 ? (
        <div className="admin-grid-wrap">
          <TreeGridComponent
            ref={gridRef}
            dataSource={rows}
            idMapping="id"
            parentIdMapping="parentId"
            treeColumnIndex={0}
            id="credits"
            allowRowDragAndDrop
            rowHeight={44}
            allowResizing
            selectionSettings={SELECTION}
            toolbar={TOOLBAR}
            searchSettings={SEARCH_SETTINGS}
            gridLines="Horizontal"
            enableStickyHeader
            rowDrop={handleDrop}
            rowDataBound={rowDataBound}
            recordDoubleClick={(args: { rowData?: TreeRow }) => {
              const row = args.rowData;
              if (row) navigate(`/${row.kind === "Category" ? CATEGORIES : CREDITS}/${row.slug}`);
            }}
          >
            <ColumnsDirective>
              <ColumnDirective field="name" headerText="Name" width={300} />
              <ColumnDirective field="kind" headerText="Kind" width={115} />
              <ColumnDirective field="count" headerText="Credits" width={85} textAlign="Right" />
              <ColumnDirective field="image" headerText="Image" width={75} />
              {/* Before the long columns, so the buttons are in view without scrolling sideways. */}
              <ColumnDirective headerText="Actions" width={270} template={actionsTemplate} />
              <ColumnDirective field="link" headerText="URL" width={280} />
              <ColumnDirective field="slug" headerText="Slug" width={200} />
              <ColumnDirective field="id" headerText="Id" width={0} visible={false} isPrimaryKey />
            </ColumnsDirective>
            <Inject services={[RowDD, Selection, Toolbar, Resize]} />
          </TreeGridComponent>
        </div>
      ) : null}
    </>
  );
}
