import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeHashtag,
  analyzeProfile,
  engagementOf,
  formatOf,
  hookOf,
  normalizeHashtag,
  normalizeUsername,
  type IgMedia,
} from "../src/instagram-analysis.ts";

const post = (p: Partial<IgMedia> & { id: string }): IgMedia => ({
  caption: null,
  media_type: "IMAGE",
  media_product_type: "FEED",
  permalink: `https://www.instagram.com/p/${p.id}/`,
  timestamp: null,
  like_count: 0,
  comments_count: 0,
  view_count: null,
  ...p,
});
const close = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

describe("normalizeUsername y normalizeHashtag", () => {
  it("acepta @, mayúsculas y URLs de perfil", () => {
    assert.equal(normalizeUsername("@Elevatec.TechLearn "), "elevatec.techlearn");
    assert.equal(normalizeUsername("https://www.instagram.com/my.usp/?hl=es"), "my.usp");
  });
  it("rechaza lo que no puede ser un usuario (también inyecciones en la expresión de campos)", () => {
    assert.equal(normalizeUsername("hola mundo"), null);
    assert.equal(normalizeUsername("x){id}"), null);
    assert.equal(normalizeUsername("a".repeat(31)), null);
  });
  it("hashtags: sin #, en minúsculas, con tildes; sin espacios ni símbolos", () => {
    assert.equal(normalizeHashtag("#IAGenerativa"), "iagenerativa");
    assert.equal(normalizeHashtag("diseño"), "diseño");
    assert.equal(normalizeHashtag("ia generativa"), null);
  });
});

describe("formato, engagement y gancho", () => {
  it("clasifica reels, carruseles, vídeos e imágenes", () => {
    assert.equal(formatOf({ media_type: "VIDEO", media_product_type: "REELS" }), "reel");
    assert.equal(formatOf({ media_type: "CAROUSEL_ALBUM", media_product_type: "FEED" }), "carrusel");
    assert.equal(formatOf({ media_type: "VIDEO", media_product_type: "FEED" }), "vídeo");
    assert.equal(formatOf({ media_type: "IMAGE", media_product_type: null }), "imagen");
  });
  it("engagement nulo si oculta likes o no hay seguidores", () => {
    close(engagementOf({ like_count: 90, comments_count: 10 }, 1000), 0.1);
    assert.equal(engagementOf({ like_count: null, comments_count: 10 }, 1000), null);
    assert.equal(engagementOf({ like_count: 90, comments_count: 10 }, 0), null);
  });
  it("el gancho es la primera línea con texto, recortada", () => {
    assert.equal(hookOf("\n  Deja de perder leads  \nSegunda línea"), "Deja de perder leads");
    assert.equal(hookOf("x".repeat(200), 10), "xxxxxxxxx…");
  });
});

describe("analyzeProfile", () => {
  const now = new Date("2026-11-25T12:00:00Z");
  // Todas las fechas caen en martes.
  const s = analyzeProfile(
    10_000,
    [
      post({ id: "1", media_type: "VIDEO", media_product_type: "REELS", like_count: 300, comments_count: 20, view_count: 9000, timestamp: "2026-11-24T18:00:00Z", caption: "Reel top\n#ia #marketing" }),
      post({ id: "2", media_type: "CAROUSEL_ALBUM", like_count: 100, comments_count: 10, timestamp: "2026-11-17T18:00:00Z", caption: "Carrusel #ia" }),
      post({ id: "3", like_count: 40, comments_count: 0, timestamp: "2026-11-10T09:00:00Z", caption: "Imagen" }),
      post({ id: "4", media_type: "VIDEO", media_product_type: "REELS", like_count: 200, comments_count: 0, view_count: 5000, timestamp: "2026-11-03T18:00:00Z", caption: "Otro reel #ia" }),
      post({ id: "5", like_count: null, comments_count: 3, timestamp: "2026-10-27T09:00:00Z", caption: "Likes ocultos" }),
    ],
    now,
  );
  it("frecuencia, días desde la última y engagement sin los likes ocultos", () => {
    assert.equal(s.posts_analyzed, 5);
    assert.equal(s.posts_per_week, 1);
    assert.equal(s.days_since_last_post, 0);
    close(s.avg_engagement, (0.032 + 0.011 + 0.004 + 0.02) / 4);
    close(s.median_engagement, (0.011 + 0.02) / 2);
  });
  it("formatos, mejores publicaciones, hashtags, días y franjas (hora de Madrid)", () => {
    const reel = s.formats.find((f) => f.format === "reel")!;
    assert.equal(reel.posts, 2);
    close(reel.avg_engagement, 0.026);
    assert.equal(reel.avg_views, 7000);
    assert.match(s.top_posts[0].permalink!, /\/p\/1\//);
    assert.equal(s.top_hashtags[0], "ia");
    assert.deepEqual(s.best_weekdays, ["martes"]);
    assert.equal(s.best_hours[0], "tarde (16-20 h)");
  });
  it("sin publicaciones no rompe", () => {
    const e = analyzeProfile(100, [], now);
    assert.equal(e.avg_engagement, null);
    assert.deepEqual(e.top_posts, []);
  });
});

describe("analyzeHashtag", () => {
  it("ordena por interacciones y saca hashtags relacionados sin el propio", () => {
    const h = analyzeHashtag("ia", [
      post({ id: "a", like_count: 10, comments_count: 1, caption: "#ia #agentes" }),
      post({ id: "b", media_type: "CAROUSEL_ALBUM", like_count: 500, comments_count: 50, caption: "#ia #agentes #seo" }),
    ]);
    assert.equal(h.top_posts[0].interactions, 550);
    assert.deepEqual(h.related_hashtags, ["agentes", "seo"]);
  });
});
