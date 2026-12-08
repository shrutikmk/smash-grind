import assert from "node:assert/strict";
import { test } from "node:test";
import { describeHekateRelease, pickPayloadAsset } from "../../server/hekate.mjs";

const release = {
  tag_name: "v6.5.4",
  name: "hekate v6.5.4 & Nyx v1.9.4",
  html_url: "https://github.com/CTCaer/hekate/releases/tag/v6.5.4",
  published_at: "2026-09-28T00:06:10Z",
  assets: [
    {
      name: "hekate_ctcaer_6.5.4_Nyx_1.9.4.zip",
      size: 895887,
      browser_download_url: "https://github.com/CTCaer/hekate/releases/download/v6.5.4/hekate_ctcaer_6.5.4_Nyx_1.9.4.zip",
    },
    {
      name: "hekate_ctcaer_6.5.4__ram8GB.bin",
      size: 110144,
      browser_download_url: "https://github.com/CTCaer/hekate/releases/download/v6.5.4/hekate_ctcaer_6.5.4__ram8GB.bin",
    },
    {
      name: "hekate_ctcaer_6.5.4.bin",
      size: 110144,
      browser_download_url: "https://github.com/CTCaer/hekate/releases/download/v6.5.4/hekate_ctcaer_6.5.4.bin",
    },
  ],
};

test("pickPayloadAsset uses the standard hekate bin", () => {
  assert.equal(pickPayloadAsset(release.assets)?.name, "hekate_ctcaer_6.5.4.bin");
  assert.equal(pickPayloadAsset([]), null);
  assert.equal(pickPayloadAsset(undefined), null);
});

test("describeHekateRelease keeps the repo link and Nyx version", () => {
  const described = describeHekateRelease(release);
  assert.equal(described.tag, "v6.5.4");
  assert.equal(described.nyx, "1.9.4");
  assert.equal(described.repoUrl, "https://github.com/CTCaer/hekate");
  assert.equal(described.asset.name, "hekate_ctcaer_6.5.4.bin");
  assert.equal(described.asset.size, 110144);
});

test("describeHekateRelease returns null when the payload bin is missing", () => {
  assert.equal(describeHekateRelease({ ...release, assets: [release.assets[0]] }), null);
});
