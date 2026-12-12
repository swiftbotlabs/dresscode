import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
execFileSync("node_modules/.bin/esbuild", ["src/limits.ts", "--bundle", "--format=esm", "--outdir=test/.build", "--log-level=error"]);
const L = await import("./.build/limits.js");

test("per-client key: IPv4 as is, IPv6 by /64", () => {
  assert.equal(L.ipKey("203.0.113.7"), "203.0.113.7");
  assert.equal(L.ipKey("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(L.ipKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(L.ipKey("2001:DB8:1:2::1"), "2001:db8:1:2::/64");
  assert.equal(L.ipKey("2001:0db8:0001:0002:ffff::9"), "2001:db8:1:2::/64");
  assert.equal(L.ipKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(L.ipKey("::1"), "0:0:0:0::/64");
  // every address in one /64 is one client
  const a = L.ipKey("2a02:1234:5678:9abc:1::1"), b = L.ipKey("2a02:1234:5678:9abc:ffff:ffff:ffff:fffe");
  assert.equal(a, b);
  assert.notEqual(L.ipKey("2a02:1234:5678:9abd::1"), a);
  for (const bad of ["1:2:3", "zz::1", "1::2::3", "1:2:3:4:5:6:7:8:9"]) assert.equal(L.ipKey(bad), "other", bad);
  assert.equal(L.ipKey(null), "local");
});

test("limits fail closed on malformed values", () => {
  assert.equal(L.limitOf(undefined, 6), 6);
  assert.equal(L.limitOf("30", 6), 30);
  for (const bad of ["abc", "NaN", "-1", "Infinity"]) assert.equal(L.limitOf(bad, 6), null, bad);
});

test("readCapped refuses oversize bodies with and without content-length", async () => {
  const big = new Uint8Array(5000);
  await assert.rejects(L.readCapped(new Request("http://x/", { method: "POST", body: big }), 4000), L.TooLarge);
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3000)); c.enqueue(new Uint8Array(3000)); c.close(); } });
  await assert.rejects(L.readCapped(new Request("http://x/", { method: "POST", body: stream, duplex: "half" }), 4000), L.TooLarge);
  assert.equal((await L.readCapped(new Request("http://x/", { method: "POST", body: new Uint8Array(100) }), 4000)).byteLength, 100);
});

test("sameHex", () => {
  assert.ok(L.sameHex("abc1", "abc1"));
  assert.ok(!L.sameHex("abc1", "abc2"));
  assert.ok(!L.sameHex("abc", "abc1"));
});
