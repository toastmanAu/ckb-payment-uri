import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCkbUri, minimumCapacityShannons, describeData, toHex } from "./ckb-uri.mjs";

const vectors = JSON.parse(readFileSync(new URL("./vectors.json", import.meta.url), "utf8"));
const BASE = "nervos:ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdnnw7qkdnnclfkg59uzn8umtfd2kwxceqxwquc4";
const expand = (uri) => (uri === "GENERATED:data-257" ? `${BASE}?data=${"a".repeat(257)}` : uri);

for (const v of vectors.valid) {
  test(`valid: ${v.name}`, () => {
    const r = parseCkbUri(v.uri);
    const e = v.expect;
    if ("network" in e) assert.equal(r.network, e.network);
    if ("format" in e) assert.equal(r.format, e.format);
    if ("codeHash" in e) assert.equal(r.lock.codeHash, e.codeHash);
    if ("hashType" in e) assert.equal(r.lock.hashType, e.hashType);
    if ("args" in e) assert.equal(r.lock.args, e.args);
    if ("amountShannons" in e) assert.equal(r.amountShannons, BigInt(e.amountShannons));
    if ("dataHex" in e) assert.equal(r.data ? toHex(r.data) : null, e.dataHex);
    if ("label" in e) assert.equal(r.label, e.label);
    if ("message" in e) assert.equal(r.message, e.message);
    if ("extensions" in e) assert.deepEqual(r.extensions.map((x) => [x.key, x.value]), e.extensions);
    if ("minimumCapacityShannons" in e) assert.equal(minimumCapacityShannons(r), BigInt(e.minimumCapacityShannons));
  });
}

for (const v of vectors.invalid) {
  test(`invalid: ${v.name}`, () => {
    assert.throws(() => parseCkbUri(expand(v.uri), { network: v.walletNetwork }), (err) => err.code === v.error);
  });
}

test("exactly 256 bytes of data is accepted at the default limit", () => {
  assert.equal(parseCkbUri(`${BASE}?data=${"a".repeat(256)}`).data.length, 256);
});

test("describeData shows printable UTF-8 as text and anything else as hex", () => {
  assert.equal(describeData(new TextEncoder().encode("INV-2026-0042")).kind, "text");
  assert.equal(describeData(Uint8Array.from([0xde, 0xad, 0xbe, 0xef])).kind, "binary");
  assert.equal(describeData(new TextEncoder().encode("pay‮evil")).kind, "binary"); // bidi override
  assert.equal(describeData(new TextEncoder().encode("line\nbreak")).kind, "binary");
});

test("a URLSearchParams decoder would corrupt '+' (why the spec forbids form decoding)", () => {
  const raw = "data=Table%207+tip";
  assert.equal(new URLSearchParams(raw).get("data"), "Table 7 tip");
  assert.equal(new TextDecoder().decode(parseCkbUri(`${BASE}?${raw}`).data), "Table 7+tip");
});
