import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { SESSION_COOKIE_NAME } from "../src/auth/requireAuth.js";
import { createSessionToken } from "../src/auth/sessionToken.js";
import { getDb } from "../src/v2/db.js";
import { ensureIndexes } from "../src/v2/indexes.js";
import { mongoAvailable, resetDb, SKIP_MESSAGE, stopMongo } from "./helpers/mongo.js";

// The Credits page's content (HD-24): rich-text descriptions are cleaned on
// save, and a credit must sit in a category that exists to be published.

const app = createApp();
const COOKIE_SECRET = "test-cookie-secret-test-cookie-secret";

const dockerMongo = await mongoAvailable();

const authCookie = (): string =>
  `${SESSION_COOKIE_NAME}=${createSessionToken({ secret: COOKIE_SECRET, subject: "owner", ttlSeconds: 3600 })}`;

const credit = (overrides: Record<string, unknown> = {}) => ({
  slug: "millennium-falcon",
  sortOrder: 0,
  title: "Millennium Falcon",
  categorySlug: "3d-models",
  description: "<p>Model by a test author.</p>",
  linkLabel: "",
  url: "",
  mediaId: "",
  ...overrides,
});

const post = (entity: string, body: unknown) =>
  request(app).post(`/api/v2/admin/${entity}`).set("Cookie", authCookie()).send(body);

describe.skipIf(!dockerMongo)(`v2 credits (${dockerMongo ? "docker" : SKIP_MESSAGE})`, () => {
  beforeAll(async () => {
    await ensureIndexes(getDb());
  }, 60_000);

  afterAll(async () => {
    await stopMongo();
  });

  beforeEach(async () => {
    await resetDb();
    await ensureIndexes(getDb());
    await post("creditCategories", { slug: "3d-models", sortOrder: 0, name: "3D Models" }).expect(201);
  });

  it("cleans the description on save and stores blank optional fields as none", async () => {
    const created = await post(
      "credits",
      credit({ description: '<p onclick="x()">Model<script>alert(1)</script> <a href="https://example.com">site</a></p>' }),
    ).expect(201);

    expect(created.body.description).toBe(
      '<p>Model <a href="https://example.com" target="_blank" rel="noopener noreferrer">site</a></p>',
    );
    expect(created.body.url ?? null).toBeNull();
    expect(created.body.mediaId ?? null).toBeNull();
  });

  it("refuses a description that is empty once cleaned", async () => {
    const response = await post("credits", credit({ description: "<p><br></p>" }));

    expect(response.status).toBe(400);
    expect(response.body.error.details).toEqual([{ path: "description", message: "A description is required" }]);
  });

  it("saves a record read back with null optional fields, as a drag does", async () => {
    const created = await post("credits", credit()).expect(201);

    await request(app)
      .put("/api/v2/admin/credits/millennium-falcon")
      .set("Cookie", authCookie())
      .send({ ...credit({ linkLabel: null, url: null, mediaId: null, sortOrder: 3 }), version: created.body.version })
      .expect(200);
  });
});
