// One-off: Dana Profili was listed as a client site inside "Attorney Websites".
// It becomes its own StormScape project, with the same images and text, and
// leaves Attorney Websites.
//   node --import tsx scripts/move-dana-profili.mts            (dry run)
//   node --import tsx scripts/move-dana-profili.mts --write    (production)
//
// Writes the draft only: the live site changes when the draft is published
// from the admin. Run `npm run db:pull` first for a backup.
import { MongoClient } from "mongodb";
import { portfolioEntrySchema } from "../packages/content-schema/src/index.ts";
import { fromDb, toDb } from "../api/src/v2/storageCodec.ts";
import { productionMongo } from "./lib/production.mjs";

const FROM = "attorney-websites";
const VARIANT = "attorney-dana-profili";
const NEW_SLUG = "dana-profili";
const BY = "script:move-dana-profili";
const write = process.argv.includes("--write");

const { uri, dbName, host } = productionMongo("move-dana-profili");
const client = new MongoClient(uri);
await client.connect();
try {
  const entries = client.db(dbName).collection("portfolioEntries");
  const all = await entries.find({}).sort({ sortOrder: 1 }).toArray();
  const from = all.find((doc) => doc.slug === FROM);
  if (!from) throw new Error(`No portfolio entry "${FROM}" in ${dbName}`);
  if (all.some((doc) => doc.slug === NEW_SLUG)) {
    console.log(`[move] "${NEW_SLUG}" already exists in ${dbName}; nothing to do.`);
    process.exit(0);
  }
  // Media references are ObjectIds in the database and hex strings in the schema.
  const variants = fromDb(from.clientVariants ?? []) as Array<Record<string, unknown>>;
  const variant = variants.find((v) => v.slug === VARIANT);
  if (!variant) throw new Error(`"${FROM}" has no client site "${VARIANT}"`);

  const gallery = ((variant.galleryMedia ?? []) as Array<Record<string, unknown>>).map((item) => ({
    ...item,
    slug: String(item.slug).replace(/^attorney-/, ""),
  }));
  // Same ring as Attorney Websites, listed right after it.
  const entry = portfolioEntrySchema.parse({
    slug: NEW_SLUG,
    sortOrder: Number(from.sortOrder) + 1,
    coreSlug: "stormscape",
    placement: from.placement,
    title: variant.title,
    mediaId: variant.mediaId,
    coverComment: variant.coverComment ?? "",
    description: variant.description,
    technologySlugs: variant.technologySlugs ?? [],
    year: variant.year ?? null,
    fit: variant.fit,
    galleryMedia: gallery,
    links: variant.links ?? [],
    clientVariants: [],
  });
  const remaining = variants.filter((v) => v.slug !== VARIANT);

  console.log(`[move] ${dbName} on ${host}${write ? "" : " (dry run)"}`);
  console.log(`[move] new entry "${NEW_SLUG}": "${entry.title}", cover ${entry.mediaId}, ${entry.galleryMedia.length} gallery images: ${entry.galleryMedia.map((g) => g.slug).join(", ")}`);
  console.log(`[move] "${FROM}" keeps ${remaining.length} client sites: ${remaining.map((v) => v.slug).join(", ")}`);
  if (!write) process.exit(0);

  const now = new Date();
  await entries.insertOne({ ...(toDb(entry) as Record<string, unknown>), version: 1, createdAt: now, updatedAt: now, updatedBy: BY });
  const updated = await entries.updateOne(
    { _id: from._id, version: from.version },
    { $set: { clientVariants: toDb(remaining), updatedAt: now, updatedBy: BY }, $inc: { version: 1 } },
  );
  if (updated.modifiedCount !== 1) throw new Error(`"${FROM}" changed during the run; the new entry was added but "${FROM}" was not updated.`);
  // Everything after Attorney Websites moves down one to make room.
  const order = all.flatMap((doc) => (doc.slug === FROM ? [FROM, NEW_SLUG] : [String(doc.slug)]));
  await entries.bulkWrite(
    order.map((slug, index) => ({ updateOne: { filter: { slug }, update: { $set: { sortOrder: index } } } })),
  );
  console.log(`[move] Done: "${NEW_SLUG}" added after "${FROM}", "${VARIANT}" removed from it. Publish from the admin to go live.`);
} finally {
  await client.close();
}
