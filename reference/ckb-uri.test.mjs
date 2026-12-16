import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCkbUri, minimumCapacityShannons, describeData, describeText, toHex } from "./ckb-uri.mjs";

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

// Invisible and direction-changing characters that a hand-picked list tends to miss.
const SPOOF_CHARS = {
  "ALM U+061C": "\u061C", "soft hyphen U+00AD": "\u00AD", "ZWSP U+200B": "\u200B",
  "ZWNJ U+200C": "\u200C", "LRM U+200E": "\u200E", "RLM U+200F": "\u200F",
  "LRO U+202D": "\u202D", "RLI U+2067": "\u2067", "BOM U+FEFF": "\uFEFF",
  "line separator U+2028": "\u2028", "private use U+E000": "\uE000",
  // Not Cc/Cf but still blank or invisible (Default_Ignorable_Code_Point, Braille blank, non-ASCII spaces).
  "CGJ U+034F": "\u034F", "Hangul filler U+3164": "\u3164", "Hangul choseong filler U+115F": "\u115F",
  "variation selector U+FE00": "\uFE00", "Braille blank U+2800": "\u2800",
  "no-break space U+00A0": "\u00A0", "ideographic space U+3000": "\u3000",
};

for (const [name, ch] of Object.entries(SPOOF_CHARS)) {
  test(`describeData shows data containing ${name} as hex`, () => {
    assert.equal(describeData(new TextEncoder().encode(`INV${ch}42`)).kind, "binary");
  });
  test(`describeText flags label/message text containing ${name}`, () => {
    const d = describeText(`Official${ch}Store`);
    assert.equal(d.safe, false);
    assert.ok(!d.escaped.includes(ch), "escaped form must not contain the raw character");
    assert.match(d.escaped, /\\u\{[0-9A-F]+\}/);
  });
}

test("describeText passes ordinary text, including non-Latin scripts and emoji, unchanged", () => {
  for (const t of ["Café Nervos", "Lunch & coffee", "咖啡店", "متجر", "☕ 🙂"]) {
    assert.deepEqual(describeText(t), { safe: true, text: t, escaped: t });
  }
});

test("parsed label and message can be screened with describeText", () => {
  const addr = vectors.valid[0].uri.split("?")[0];
  const p = parseCkbUri(`${addr}?label=Official%E2%80%AEerotS&message=hi`);
  assert.equal(describeText(p.label).safe, false);
  assert.equal(describeText(p.message).safe, true);
});

test("describeData shows data with a LEADING byte order mark as hex (TextDecoder strips it by default)", () => {
  const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("INV-42")]);
  assert.equal(describeData(bytes).kind, "binary");
});

test("describeData text, when shown, re-encodes to exactly the data bytes", () => {
  const bytes = new TextEncoder().encode("INV-2026-0042 Café");
  const d = describeData(bytes);
  assert.equal(d.kind, "text");
  assert.deepEqual(new TextEncoder().encode(d.text), bytes);
});
