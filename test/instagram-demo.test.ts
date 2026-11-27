import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzeProfile } from "../src/instagram-analysis.ts";
import { demoBusinessDiscovery, demoHashtagTop, demoSnapshots, DEMO_USERNAMES, isDemoMode } from "../src/instagram-demo.ts";
import { accountTrend, hashtagReport, purgeDemoData, refreshProfile } from "../src/instagram.ts";
import { SqliteStore } from "../src/store.ts";

const saved = { token: process.env.META_IG_ACCESS_TOKEN, user: process.env.META_IG_USER_ID };
beforeEach(() => {
  delete process.env.META_IG_ACCESS_TOKEN;
  delete process.env.META_IG_USER_ID;
});
afterEach(() => {
  if (saved.token) process.env.META_IG_ACCESS_TOKEN = saved.token;
  if (saved.user) process.env.META_IG_USER_ID = saved.user;
});

const now = new Date("2026-11-27T12:00:00Z");

describe("modo demo de Instagram", () => {
  it("está activo sin token de Meta y se apaga con él", () => {
    assert.equal(isDemoMode(), true);
    process.env.META_IG_ACCESS_TOKEN = "x";
    process.env.META_IG_USER_ID = "1";
    assert.equal(isDemoMode(), false);
  });

  it("las cuentas de ejemplo dan siempre los mismos datos, sin enlaces", () => {
    const a = demoBusinessDiscovery("demo_agencia_ia", 25, now);
    const b = demoBusinessDiscovery("demo_agencia_ia", 25, now);
    assert.deepEqual(a, b);
    assert.equal(a.media.length, 25);
    assert.ok(a.media.every((m) => m.permalink === null && m.id.startsWith("demo_")));
    assert.ok(a.media.every((m) => Date.parse(m.timestamp!) < now.getTime()));
  });

  it("cada cuenta tiene su perfil: los reels funcionan en una y los carruseles en otra", () => {
    const best = (u: string) => {
      const d = demoBusinessDiscovery(u, 40, now);
      const s = analyzeProfile(d.profile.followers_count, d.media, now);
      return [...s.formats].sort((x, y) => (y.avg_engagement ?? 0) - (x.avg_engagement ?? 0))[0].format;
    };
    assert.equal(best("demo_agencia_ia"), "reel");
    assert.equal(best("demo_geo_lab"), "carrusel");
  });

  it("una cuenta que no es de ejemplo da un error que lo explica", () => {
    assert.throws(() => demoBusinessDiscovery("hubspot"), /no existe en modo demo.*@demo_elevatec/);
  });

  it("el top de un hashtag usa las publicaciones de ejemplo que lo llevan", () => {
    const top = demoHashtagTop("ia", now);
    assert.ok(top.length > 0 && top.every((m) => m.caption!.includes("#ia")));
  });

  it("guarda las cuentas, crea histórico para Cifra y se borra todo al pasar a la API real", async () => {
    const store = new SqliteStore(":memory:");
    await refreshProfile(store, "demo_elevatec");
    const trend = await accountTrend(store, "demo_elevatec");
    assert.equal(trend.historico.length, 1 + demoSnapshots("demo_elevatec").length);
    assert.ok(trend.cambio_7_dias != null && trend.cambio_7_dias > 0);
    const h = await hashtagReport(store, "ia");
    assert.equal(h.hashtags_this_week, 0, "no gasta del límite semanal de Meta");
    assert.equal(await store.countHashtagsSince("2000-01-01"), 0);
    await store.saveProfile({ username: "hubspot", ig_id: "1", name: null, biography: null, website: null, profile_picture_url: null, followers_count: 1, follows_count: 1, media_count: 1, stats: {}, fetched_at: now.toISOString() });
    assert.equal(await purgeDemoData(store), 1);
    assert.deepEqual((await store.listProfiles()).map((p) => p.username), ["hubspot"]);
    assert.deepEqual(await store.snapshots("demo_elevatec", 50), []);
  });

  it("hay cinco cuentas de ejemplo", () => {
    assert.equal(DEMO_USERNAMES.length, 5);
  });
});
