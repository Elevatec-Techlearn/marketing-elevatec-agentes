import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupDir, backupDue, backupInfo, KEEP, makeBackup } from "../src/backup.ts";
import { SqliteStore } from "../src/store.ts";

function setup() {
  const base = mkdtempSync(join(tmpdir(), "copias-"));
  const root = join(base, "agentes");
  mkdirSync(join(root, "piezas", "elevatec", "a", "_trabajo"), { recursive: true });
  mkdirSync(join(root, "conocimiento"));
  writeFileSync(join(root, "piezas", "elevatec", "a", "01.png"), "imagen");
  writeFileSync(join(root, "piezas", "elevatec", "a", "_trabajo", "tmp.wav"), "temporal");
  writeFileSync(join(root, "conocimiento", "doc.md"), "v1");
  const store = new SqliteStore(join(root, "datos", "agentes.db"));
  return { base, root, dir: join(base, "copias"), store, end: () => (store.db.close(), rmSync(base, { recursive: true, force: true })) };
}

describe("copias de seguridad", () => {
  it("la copia se puede restaurar con los datos que aún no habían pasado al archivo principal", async () => {
    const t = setup();
    try {
      const thread = await t.store.createThread({ title: "Conversación importante", brand: "elevatec" });
      const s = await makeBackup(t.store.db, { dir: t.dir, root: t.root, now: new Date("2026-11-29T10:00:00Z") });
      assert.deepEqual([s.base, s.archivos_copiados, s.archivos_total], ["agentes-2026-11-29_110000.db", 2, 2]);
      await t.store.deleteThread(thread.id);

      const restored = new SqliteStore(join(t.dir, s.base));
      assert.equal((await restored.getThread(thread.id))?.title, "Conversación importante");
      restored.db.close();
      assert.equal(readFileSync(join(t.dir, "archivos", "piezas", "elevatec", "a", "01.png"), "utf8"), "imagen");
      assert.ok(!existsSync(join(t.dir, "archivos", "piezas", "elevatec", "a", "_trabajo")), "sin archivos temporales");
      assert.ok(!readdirSync(t.dir).some((f) => /parcial/.test(f)));
    } finally {
      t.end();
    }
  });

  it("solo copia lo nuevo o lo cambiado y no borra de la copia lo que se borra aquí", async () => {
    const t = setup();
    try {
      await makeBackup(t.store.db, { dir: t.dir, root: t.root, now: new Date("2026-11-29T10:00:00Z") });
      writeFileSync(join(t.root, "conocimiento", "doc.md"), "versión dos");
      rmSync(join(t.root, "piezas", "elevatec", "a", "01.png"));
      const s = await makeBackup(t.store.db, { dir: t.dir, root: t.root, now: new Date("2026-11-30T10:00:00Z") });
      assert.deepEqual([s.archivos_copiados, s.archivos_total], [1, 1]);
      assert.equal(readFileSync(join(t.dir, "archivos", "conocimiento", "doc.md"), "utf8"), "versión dos");
      assert.ok(existsSync(join(t.dir, "archivos", "piezas", "elevatec", "a", "01.png")));
    } finally {
      t.end();
    }
  });

  it("toca una al día en hora de Madrid, o si ha desaparecido el archivo; guarda las últimas y no toca otros archivos", async () => {
    const t = setup();
    try {
      assert.ok(backupDue(t.dir));
      mkdirSync(t.dir, { recursive: true });
      writeFileSync(join(t.dir, "agentes-mi-copia.db"), "mía");
      let last = "";
      for (let d = 1; d <= KEEP + 2; d++) last = (await makeBackup(t.store.db, { dir: t.dir, root: t.root, now: new Date(Date.UTC(2026, 10, d, 9)) })).base;
      assert.equal((await backupInfo(t.dir)).bases, KEEP);
      assert.ok(!existsSync(join(t.dir, "agentes-2026-11-01_100000.db")));
      assert.ok(existsSync(join(t.dir, "agentes-mi-copia.db")));
      assert.equal(backupDue(t.dir, new Date("2026-11-16T22:30:00Z")), false, "23:30 del mismo día en Madrid");
      assert.equal(backupDue(t.dir, new Date("2026-11-16T23:30:00Z")), true, "00:30 del día siguiente en Madrid");
      rmSync(join(t.dir, last));
      assert.equal(backupDue(t.dir, new Date("2026-11-16T10:00:00Z")), true);
    } finally {
      t.end();
    }
  });

  it("si falla, lo deja apuntado, conserva las copias buenas y no deja archivos a medias", async () => {
    const t = setup();
    try {
      const good = await makeBackup(t.store.db, { dir: t.dir, root: t.root, now: new Date("2026-11-28T10:00:00Z") });
      // La carpeta donde iría un archivo está ocupada: la copia de los archivos no puede terminar.
      mkdirSync(join(t.dir, "archivos", "conocimiento", "nuevo.md.parcial"), { recursive: true });
      writeFileSync(join(t.root, "conocimiento", "nuevo.md"), "x");
      await assert.rejects(makeBackup(t.store.db, { dir: t.dir, root: t.root, now: new Date("2026-11-29T10:00:00Z") }));
      const info = await backupInfo(t.dir);
      assert.equal(info.ultima?.base, good.base);
      assert.ok(info.error?.mensaje);
      assert.ok(backupDue(t.dir, new Date("2026-11-29T11:00:00Z")), "se vuelve a intentar");
      assert.ok(existsSync(join(t.dir, good.base)));
    } finally {
      t.end();
    }
  });

  it("no acepta una carpeta dentro de los agentes y dos peticiones a la vez hacen una sola copia", async () => {
    const t = setup();
    try {
      await assert.rejects(makeBackup(t.store.db, { dir: join(t.root, "copias"), root: t.root }), /no puede estar dentro/);
      await assert.rejects(makeBackup(t.store.db, { dir: t.root, root: t.root }), /no puede estar dentro/);
      const [a, b] = await Promise.all([makeBackup(t.store.db, { dir: t.dir, root: t.root }), makeBackup(t.store.db, { dir: t.dir, root: t.root })]);
      assert.equal(a, b);
      assert.equal((await backupInfo(t.dir)).bases, 1);
      assert.equal(backupDir({ AGENTES_COPIAS: "D:\\copias" }), "D:\\copias");
      assert.match(backupDir({ LOCALAPPDATA: "C:\\L" }), /copias-agentes$/);
    } finally {
      t.end();
    }
  });
});
