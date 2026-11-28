import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { alignWords, captionGroups, captionTokens, cueTimes } from "../src/words.ts";

const say = (t: string) => captionTokens(t).map((x) => x.text).join("|");

describe("sincronización de los reels", () => {
  it("pasa los números hablados a cifras en los subtítulos", () => {
    assert.equal(say("Solo el catorce coma tres por ciento de las fuentes."), "Solo|el|14,3 %|de|las|fuentes.");
    assert.equal(say("en menos de veinticuatro horas"), "en|menos|de|24|horas");
    assert.equal(say("setenta y ocho clínicas, cuatrocientos noventa euros"), "78|clínicas,|490|euros");
    assert.equal(say("en dos mil veintiséis"), "en|2026");
    assert.equal(say("doce mil quinientas personas"), "12.500|personas");
    assert.equal(say("un ocho por ciento."), "un|8 %.");
    assert.equal(say("cien si sales primero, ochenta si sales segundo"), "100|si|sales|primero,|80|si|sales|segundo");
    assert.equal(say("cero coma cero cinco dólares"), "0,05|dólares");
  });

  it("deja en palabras los números pequeños y las expresiones", () => {
    for (const t of ["Tres pasos y dos motivos", "una de cada diez", "mil gracias", "seis u ocho semanas", "Uno, dos y tres"]) assert.equal(say(t), t.split(" ").join("|"));
    assert.equal(captionTokens("el catorce coma tres por ciento")[1].span, 5);
  });

  it("reparte los tiempos oídos y tolera lo que el reconocedor escribe distinto", () => {
    const { words, match } = alignWords(
      "Cree a tus reseñas: el catorce coma tres por ciento.",
      [
        { word: "crea", start: 0, end: 0.4 },
        { word: "tus", start: 0.6, end: 0.8 },
        { word: "reseñas", start: 0.8, end: 1.4 },
        { word: "el", start: 1.6, end: 1.7 },
        { word: "14", start: 1.7, end: 2 },
        { word: ",3", start: 2, end: 2.5 },
        { word: "%", start: 2.5, end: 3 },
      ],
      3.1,
    );
    assert.deepEqual(words.map((w) => w.text), ["Cree", "a", "tus", "reseñas:", "el", "14,3 %."]);
    assert.deepEqual(words[5], { text: "14,3 %.", start: 1.7, end: 3 });
    assert.deepEqual([words[1].start, words[1].end], [0.4, 0.6], "la palabra que falta va entre sus vecinas");
    assert.ok(match > 0.8);
    assert.ok(alignWords("Hola qué tal estás", [{ word: "gracias", start: 0, end: 1 }], 2).match < 0.2);
  });

  it("sin reconocimiento reparte la frase entera, en orden", () => {
    const { words, match } = alignWords("Pide tu auditoría gratis hoy", [], 2);
    assert.equal(match, 0);
    assert.equal(words[0].start, 0);
    assert.equal(words.at(-1)!.end, 2);
    words.slice(1).forEach((w, i) => assert.ok(w.start >= words[i].end - 0.011));
  });

  it("agrupa los subtítulos en trozos cortos y corta en los signos", () => {
    const { words } = alignWords("El resto es de terceros: reseñas, prensa y webs que no controlas.", [], 5);
    const g = captionGroups(words).map((x) => x.map((w) => w.text).join(" "));
    assert.equal(g.join(" "), "El resto es de terceros: reseñas, prensa y webs que no controlas.");
    assert.ok(g.every((t) => t.length <= 26), g.join(" / "));
    assert.equal(g[0], "El resto es de terceros:");
  });

  it("cada elemento aparece en su palabra; los que no se nombran se reparten en orden", () => {
    const { words } = alignWords(
      "Son reseñas prensa y webs",
      [
        { word: "Son", start: 0, end: 0.3 },
        { word: "reseñas", start: 1, end: 1.6 },
        { word: "prensa", start: 2, end: 2.6 },
        { word: "y", start: 2.8, end: 2.9 },
        { word: "webs", start: 3, end: 3.5 },
      ],
      3.6,
    );
    assert.deepEqual(cueTimes(["Reseñas reales", "Prensa", "Otras webs"], words, 3.6), [1, 2, 3]);
    assert.deepEqual(cueTimes(["Reseñas", "Cosa sin nombrar", "Webs"], words, 3.6), [1, 2, 3]);
    // Todo se nombra al final: el primero entra pronto, hay separación y queda tiempo para leer.
    const late = alignWords("Aquí no se dice nada hasta que salen reseñas prensa webs", [], 6).words;
    const paced = cueTimes(["Reseñas", "Prensa", "Webs"], late, 6, { gap: 1, first: 1.2, limit: 4.9 });
    assert.ok(paced[0] <= 1.2 && paced[1] - paced[0] >= 1 && paced[2] - paced[1] >= 0.999 && paced[2] <= 4.9, paced.join());
    for (const [labels, dur] of [[["aaaa", "bbbb", "cccc", "dddd"], 3.6], [["a1", "b1", "c1", "d1"], 0.9]] as const) {
      const t = cueTimes([...labels], words.slice(0, 1), dur);
      t.slice(1).forEach((x, i) => assert.ok(x > t[i], t.join()));
      assert.ok(t.every((x) => x >= 0 && x <= dur), t.join());
    }
  });
});
