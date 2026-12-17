// Proves the "every photo belongs to a project" migration on a database that already has photos and
// share links without a project, as every studio's database did before it.
//   pnpm verify:migration
// Needs Postgres (pnpm services:up) and DATABASE_URL. Makes a throwaway database next to yours,
// applies the migrations before this one, adds photos and links, applies this one, checks that no row
// is left without a project, and drops the throwaway database. Your own database is not touched.
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const MIGRATION = '20261216180000_every_photo_in_a_project';
const folder = fileURLToPath(new URL('../prisma/migrations/', import.meta.url));

try {
  process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
} catch {
  // CI sets DATABASE_URL itself.
}
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL (see .env.example).');

let failed = false;
function check(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

const names = (await readdir(folder, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const at = names.indexOf(MIGRATION);
if (at < 0) throw new Error(`${MIGRATION} is not in ${folder}`);
const sql = (name: string) => readFile(`${folder}${name}/migration.sql`, 'utf8');

const scratch = `shotroom_migration_${randomBytes(4).toString('hex')}`;
const admin = new pg.Client({ connectionString: url });
await admin.connect();
await admin.query(`CREATE DATABASE "${scratch}"`);
const target = new URL(url);
target.pathname = `/${scratch}`;
const db = new pg.Client({ connectionString: target.toString() });

try {
  await db.connect();
  for (const name of names.slice(0, at)) await db.query(await sql(name));

  // Two studios, as they were before projects held photos.
  const [a, b, user, client, project, event] = Array.from({ length: 6 }, () => randomUUID()) as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const photos = { underEvent: randomUUID(), loose: randomUUID(), deleted: randomUUID() };
  const otherPhoto = randomUUID();
  const links = { loose: randomUUID(), filed: randomUUID(), other: randomUUID() };

  await db.query(
    `INSERT INTO "Company" (id, name, slug, "updatedAt") VALUES ($1, 'A', $1, now()), ($2, 'B', $2, now())`,
    [a, b],
  );
  await db.query(
    `INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Owner', $1 || '@example.test', now())`,
    [user],
  );
  await db.query(
    `INSERT INTO "Client" (id, "companyId", name, "updatedAt") VALUES ($1, $2, 'Priya', now())`,
    [client, a],
  );
  await db.query(
    `INSERT INTO "Project" (id, "companyId", name, "clientId", "updatedAt") VALUES ($1, $2, 'Wedding', $3, now())`,
    [project, a, client],
  );
  await db.query(
    `INSERT INTO "Event" (id, "companyId", "projectId", name, "updatedAt") VALUES ($1, $2, $3, 'Haldi', now())`,
    [event, a, project],
  );
  await db.query(
    `INSERT INTO "Image" (id, "companyId", "originalFilename", kind, status, "eventId", "deletedAt", "updatedAt") VALUES
       ($1, $4, 'under-event.jpg', 'JPEG', 'UPLOADED', $5, NULL, now()),
       ($2, $4, 'loose.jpg', 'JPEG', 'UPLOADED', NULL, NULL, now()),
       ($3, $4, 'deleted.jpg', 'JPEG', 'UPLOADED', NULL, now(), now()),
       ($6, $7, 'other.jpg', 'JPEG', 'UPLOADED', NULL, NULL, now())`,
    [photos.underEvent, photos.loose, photos.deleted, a, event, otherPhoto, b],
  );
  await db.query(
    `INSERT INTO "ShareLink" (id, "companyId", name, "createdById", "projectId", "updatedAt") VALUES
       ($1, $4, 'Old link', $5, NULL, now()),
       ($2, $4, 'Wedding link', $5, $6, now()),
       ($3, $7, 'Other studio link', $5, NULL, now())`,
    [links.loose, links.filed, links.other, a, user, project, b],
  );

  for (const name of names.slice(at)) await db.query(await sql(name));
  console.log(`Applied ${names.length - at} migration(s) from ${MIGRATION}.`);

  const count = async (query: string) => Number((await db.query(query)).rows[0].count);
  check(
    (await count(`SELECT count(*) FROM "Image" WHERE "projectId" IS NULL`)) === 0,
    'no photo is left without a project',
  );
  check(
    (await count(`SELECT count(*) FROM "ShareLink" WHERE "projectId" IS NULL`)) === 0,
    'no share link is left without a project',
  );

  const imported = await db.query<{ companyId: string; id: string; clientId: string | null }>(
    `SELECT "companyId", id, "clientId" FROM "Project" WHERE "isImported" AND name = 'Imported photos'`,
  );
  const importedOf = (company: string): string[] =>
    imported.rows.filter((row) => row.companyId === company).map((row) => row.id);
  check(
    importedOf(a).length === 1 && importedOf(b).length === 1 && imported.rows.length === 2,
    'each studio has exactly one "Imported photos" project',
  );
  check(
    imported.rows.every((row) => row.clientId === null),
    'the imported projects have no client',
  );

  const projectOf = async (table: 'Image' | 'ShareLink', id: string) =>
    (await db.query(`SELECT "projectId" FROM "${table}" WHERE id = $1`, [id])).rows[0]?.projectId;
  check(
    (await projectOf('Image', photos.underEvent)) === project,
    "a photo under an event is in that event's project",
  );
  check(
    (await projectOf('Image', photos.loose)) === importedOf(a)[0] &&
      (await projectOf('Image', photos.deleted)) === importedOf(a)[0],
    'loose photos, deleted ones included, are in their studio\'s "Imported photos"',
  );
  check(
    (await projectOf('Image', otherPhoto)) === importedOf(b)[0],
    'photos stay in their own studio',
  );
  check(
    (await projectOf('ShareLink', links.loose)) === importedOf(a)[0] &&
      (await projectOf('ShareLink', links.other)) === importedOf(b)[0],
    'links without a project are in their studio\'s "Imported photos"',
  );
  check(
    (await projectOf('ShareLink', links.filed)) === project,
    'a link that had a project keeps it',
  );

  const refused = await db
    .query(`UPDATE "Image" SET "projectId" = $1 WHERE id = $2`, [
      importedOf(a)[0] ?? '',
      photos.underEvent,
    ])
    .then(
      () => false,
      () => true,
    );
  check(refused, "the database refuses a photo whose event is not in the photo's project");
  const nulled = await db
    .query(
      `INSERT INTO "Image" (id, "companyId", "originalFilename", kind, "updatedAt") VALUES ($1, $2, 'x.jpg', 'JPEG', now())`,
      [randomUUID(), a],
    )
    .then(
      () => false,
      () => true,
    );
  check(nulled, 'the database refuses a new photo without a project');
} finally {
  await db.end().catch(() => {});
  await admin.query(`DROP DATABASE IF EXISTS "${scratch}"`);
  await admin.end();
}

if (failed) {
  console.log('\nMigration verification FAILED.');
  process.exit(1);
}
console.log('\nMigration verification passed.');
