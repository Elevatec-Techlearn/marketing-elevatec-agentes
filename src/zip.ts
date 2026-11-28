import { crc32 } from "node:zlib";

/**
 * ZIP mínimo, sin comprimir (los PNG ya lo están) y sin dependencias.
 * Los nombres van en UTF-8 y con la fecha indicada (hora local).
 */
export function makeZip(files: { name: string; data: Buffer }[], date = new Date()): Buffer {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const body: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    // Campos comunes a la cabecera local y al índice: versión, UTF-8, sin compresión, fecha, CRC y tamaños.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2);
    common.writeUInt16LE(0, 4);
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(day, 8);
    common.writeUInt32LE(crc32(f.data), 10);
    common.writeUInt32LE(f.data.length, 14);
    common.writeUInt32LE(f.data.length, 18);
    common.writeUInt16LE(name.length, 22);
    common.writeUInt16LE(0, 24);

    body.push(Buffer.from([0x50, 0x4b, 0x03, 0x04]), common, name, f.data);

    // Índice: comentario, disco, atributos y posición de la cabecera local.
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from([0x50, 0x4b, 0x01, 0x02, 20, 0]), common, tail, name);
    offset += 4 + common.length + name.length + f.data.length;
  }
  const index = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, index, end]);
}
