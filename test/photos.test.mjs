import test from "node:test";
import assert from "node:assert/strict";
import jpeg from "jpeg-js";
import { preparePhotos } from "../photos.mjs";

const id = "ab23de04-ef33-4999-a1ab-000000000001";
const existing = { id, label: "Spine crease", cover: false };
function raw(width = 2, height = 2) {
  const data = Buffer.alloc(width * height * 4, 222);
  const image = jpeg.encode(
    {
      width,
      height,
      data,
      comments: ["private camera detail"],
      exifBuffer: Buffer.from("private location"),
    },
    90,
  );
  return {
    data: image.data.toString("base64"),
    label: "  Front cover  ",
    cover: true,
  };
}
test("removes JPEG metadata without changing decoded pixels, and preserves the paired labels", async () => {
  const input = raw();
  assert.ok(Buffer.from(input.data, "base64").includes("private location"));
  const [clean, retained] = await preparePhotos([input, existing]);
  assert.deepEqual(retained, existing);
  assert.equal(clean.label, "Front cover");
  assert.equal(clean.cover, true);
  assert.match(clean.id, /^[0-9a-f-]{36}$/);
  const decoded = jpeg.decode(clean.bytes);
  assert.equal(decoded.width, 2);
  assert.equal(decoded.height, 2);
  assert.deepEqual(decoded.data, jpeg.decode(Buffer.from(input.data, "base64")).data);
  assert.ok(!Buffer.from(clean.bytes).includes("private"));
  assert.deepEqual(await preparePhotos([]), []);
});
test("rejects invalid roles, counts, labels, identifiers and malformed or oversized images", async () => {
  const cover = { ...existing, cover: true };
  for (const photos of [
    null,
    [null],
    [existing],
    [cover, cover],
    Array(5).fill(cover),
    [cover, existing],
    [{ ...cover, id: "unexpected" }],
    [{ ...cover, cover: 1 }],
    [{ ...cover, label: " " }],
    [{ ...cover, label: "x".repeat(81) }],
    [{ ...cover, label: "a\nb" }],
    [{ ...raw(), id }],
    [{ ...raw(), data: "AA==" }],
    [{ ...raw(), data: "/9gAAf/Z" }],
    [{ ...raw(), data: "A".repeat(246000) }],
    [raw(961, 1)],
    [raw(1, 961)],
  ]) {
    await assert.rejects(preparePhotos(photos), { status: 400 });
  }
});

test("strips every APP/comment payload and refuses misplaced markers or appended bytes", async () => {
  const fixture = raw(32, 48);
  const image = Buffer.from(fixture.data, "base64");
  const segments = Array.from({ length: 17 }, (_, i) => {
    const payload = Buffer.from("PRIVATE-METADATA-" + i);
    const marker = i === 16 ? 0xfe : 0xe0 + i;
    return Buffer.concat([Buffer.from([255, marker, 0, payload.length + 2]), payload]);
  });
  const withPreamble = Buffer.concat([image.subarray(0, 2), ...segments, image.subarray(2)]);
  const [output] = await preparePhotos([{ ...fixture, data: withPreamble.toString("base64") }]);
  assert.ok(!Buffer.from(output.bytes).includes("PRIVATE-METADATA"));
  assert.deepEqual(jpeg.decode(output.bytes).data, jpeg.decode(image).data);
  const extra = [
    Buffer.concat([image, Buffer.from([0xff, 0xd9])]),
    Buffer.concat([image.subarray(0, -2), segments[0], image.subarray(-2)]),
    Buffer.concat([image.subarray(0, 2), Buffer.from([0xff, 0xe1, 0xff, 0xff]), image.subarray(2)]),
  ];
  for (const invalid of extra)
    await assert.rejects(preparePhotos([{ ...fixture, data: invalid.toString("base64") }]), { status: 400 });
});
