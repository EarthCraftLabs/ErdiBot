import net from 'net';

/**
 * Minecraft Server List Ping (Java Edition, Protokoll ab 1.7).
 * Liefert Spielerzahl und Version oder `null`, wenn der Server nicht antwortet.
 */

export interface ServerStatus {
  online: number;
  max: number;
  version: string | null;
}

function varInt(wert: number): Buffer {
  const bytes: number[] = [];
  let v = wert >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

/** Liest ein VarInt ab `offset`; `null`, wenn der Puffer noch nicht reicht. */
function leseVarInt(buf: Buffer, offset: number): { wert: number; laenge: number } | null {
  let wert = 0;
  for (let i = 0; i < 5; i++) {
    if (offset + i >= buf.length) return null;
    const b = buf[offset + i];
    wert |= (b & 0x7f) << (7 * i);
    if ((b & 0x80) === 0) return { wert, laenge: i + 1 };
  }
  throw new Error('VarInt zu lang');
}

export function pingMinecraft(host: string, port = 25565, timeoutMs = 5000): Promise<ServerStatus | null> {
  return new Promise((resolve) => {
    let fertig = false;
    let daten = Buffer.alloc(0);
    const socket = net.connect({ host, port });

    const ende = (ergebnis: ServerStatus | null) => {
      if (fertig) return;
      fertig = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(ergebnis);
    };
    const timer = setTimeout(() => ende(null), timeoutMs);

    socket.on('connect', () => {
      const hostBuf = Buffer.from(host, 'utf8');
      const handshake = Buffer.concat([
        varInt(0x00),
        varInt(767),
        varInt(hostBuf.length),
        hostBuf,
        Buffer.from([(port >> 8) & 0xff, port & 0xff]),
        varInt(1)
      ]);
      socket.write(Buffer.concat([varInt(handshake.length), handshake, varInt(1), varInt(0x00)]));
    });

    socket.on('data', (stueck) => {
      daten = Buffer.concat([daten, stueck]);
      try {
        const paketLaenge = leseVarInt(daten, 0);
        if (!paketLaenge || daten.length < paketLaenge.laenge + paketLaenge.wert) return;
        let pos = paketLaenge.laenge;
        const paketId = leseVarInt(daten, pos);
        if (!paketId || paketId.wert !== 0x00) return ende(null);
        pos += paketId.laenge;
        const jsonLaenge = leseVarInt(daten, pos);
        if (!jsonLaenge) return;
        pos += jsonLaenge.laenge;
        const json = JSON.parse(daten.subarray(pos, pos + jsonLaenge.wert).toString('utf8'));
        ende({
          online: Number(json?.players?.online ?? 0),
          max: Number(json?.players?.max ?? 0),
          version: typeof json?.version?.name === 'string' ? json.version.name : null
        });
      } catch {
        ende(null);
      }
    });

    socket.on('error', () => ende(null));
    socket.on('close', () => ende(null));
  });
}
