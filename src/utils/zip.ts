// A minimal zip writer (stored, no compression), enough to hand the user a
// backup of a few hundred kilobytes that any operating system can open.

const crc32 = (data: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
};

// Little-endian fields given as [value, byte width]
const record = (...fields: [number, number][]): Uint8Array => {
    const out: number[] = [];
    fields.forEach(([value, width]) => {
        for (let i = 0; i < width; i++) {
            out.push((value >>> (8 * i)) & 0xff);
        }
    });
    return Uint8Array.from(out);
};

export const createZip = (
    files: { path: string; data: Uint8Array }[]
): Uint8Array => {
    const local: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;

    files.forEach(({ path, data }) => {
        const name = new TextEncoder().encode(path);
        // version, flags (UTF-8 names), method, time, date (1980-01-01),
        // crc, sizes, name length, extra length
        const common: [number, number][] = [
            [20, 2],
            [0x0800, 2],
            [0, 2],
            [0, 2],
            [0x21, 2],
            [crc32(data), 4],
            [data.length, 4],
            [data.length, 4],
            [name.length, 2],
            [0, 2]
        ];
        const header = record([0x04034b50, 4], ...common);
        local.push(header, name, data);
        central.push(
            record(
                [0x02014b50, 4],
                [20, 2],
                ...common,
                [0, 2], // comment length
                [0, 2], // disk number
                [0, 2], // internal attributes
                [0, 4], // external attributes
                [offset, 4]
            ),
            name
        );
        offset += header.length + name.length + data.length;
    });

    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = record(
        [0x06054b50, 4],
        [0, 4],
        [files.length, 2],
        [files.length, 2],
        [centralSize, 4],
        [offset, 4],
        [0, 2]
    );

    const parts = [...local, ...central, end];
    const zip = new Uint8Array(
        parts.reduce((sum, part) => sum + part.length, 0)
    );
    let position = 0;
    parts.forEach((part) => {
        zip.set(part, position);
        position += part.length;
    });
    return zip;
};
