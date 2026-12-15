import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { addSitePhoto, getSitePhoto, loadActor, openDb, resetAndSeed, type PhotoUpload } from "../src/index.ts";

let handle: Awaited<ReturnType<typeof openDb>>;
beforeAll(async () => { handle = await openDb(); });
beforeEach(() => resetAndSeed(handle.db));
afterAll(() => handle.close());

const picture = (width = 40, height = 20) =>
  sharp({ create: { width, height, channels: 3, background: "#884422" } });
const add = async (file: Uint8Array, extra: Partial<PhotoUpload> = {}, userId = "user_field") =>
  addSitePhoto(handle.db, await loadActor(handle.db, userId, "human"), {
    projectId: "proj_maple", noteId: "note_maple_subfloor", takenOn: "2026-11-04", caption: "", file, ...extra,
  });

it("removes location data, turns the photo upright and shrinks it", async () => {
  const file = await picture(3000, 2000)
    .withExif({ IFD0: { Make: "TestCam" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  expect((await sharp(file).metadata()).exif).toBeDefined();

  const stored = await getSitePhoto(handle.db, "org_alder", await add(file));
  const result = await sharp(stored!.data).metadata();
  expect(result.exif).toBeUndefined();
  expect([result.width, result.height]).toEqual([1045, 1568]);
});

it("judges files by their contents and refuses anything that isn't a photo", async () => {
  await expect(add(Buffer.from("<script>alert(1)</script>"))).rejects.toThrow(/could not be read/);
  await expect(add(await picture().gif().toBuffer())).rejects.toThrow(/JPEG, PNG or WebP/);
  await expect(add(new Uint8Array(21 * 1024 * 1024))).rejects.toThrow(/20 MB/);
});

it("refuses duplicates, and notes from another project", async () => {
  const file = await picture().png().toBuffer();
  expect(await add(file)).toBe("photo_maple_1");
  await expect(add(file)).rejects.toThrow(/already in this project as photo_maple_1/);
  await expect(add(await picture(41).png().toBuffer(), { noteId: "note_cedar_rock" })).rejects.toThrow(/not in this project/);
});

it("keeps photos private to the company", async () => {
  const id = await add(await picture().png().toBuffer());
  expect(await getSitePhoto(handle.db, "org_other", id)).toBeNull();
  await expect(add(await picture(42).png().toBuffer(), {}, "user_other")).rejects.toThrow(/was not found/);
});
