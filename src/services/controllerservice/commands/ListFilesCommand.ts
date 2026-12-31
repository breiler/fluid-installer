import { Command } from "./Command";
import { ControllerFile } from "../types";

// One line of the recursive listing.  FluidNC indents nested entries by
// one space per level: "[DIR:<indent>name" and "[FILE: <indent>name|SIZE:n"
// (FILE has one extra leading space).
type ListEntry = {
    depth: number;
    name: string;
    isDirectory: boolean;
    size: number;
};

const parseSize = (line: string, label: string): number | undefined => {
    const match = line.match(
        new RegExp(" " + label + ":([0-9.]+) (B|KB|MB|GB)")
    );
    if (!match) {
        return undefined;
    }
    const scale = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
    return Math.floor(parseFloat(match[1]) * scale[match[2]]);
};

export class ListFilesCommand extends Command {
    entries: ListEntry[];
    // From the trailing "[/littlefs Free:98.00 KB Used:...]" line;
    // undefined if the firmware did not report it
    freeBytes: number | undefined;
    // From the same line; SPIFFS or LittleFS for the local filesystem
    fileSystemType: "spiffs" | "littlefs" | undefined;
    totalBytes: number | undefined;

    /**
     * @param sd list the SD card instead of the local filesystem
     * @param dir directory to list, relative to the filesystem root
     *            ("" or undefined for the root)
     */
    constructor(sd: boolean = false, dir?: string) {
        const base = sd ? "$SD/List" : "$LocalFS/List";
        super(dir ? base + "=" + (sd ? "/sd/" : "/localfs/") + dir : base);
        this.entries = [];
    }

    onPushMsg(line: string) {
        if (line.startsWith("FILE:")) {
            const value = line.substring(6);
            const name = value.substring(0, value.indexOf("|"));
            this.entries.push({
                depth: name.length - name.trimStart().length,
                name: name.trim(),
                isDirectory: false,
                size: parseInt(value.substring(value.indexOf("|SIZE:") + 6))
            });
            return;
        }
        if (line.startsWith("DIR:")) {
            const name = line.substring(4);
            this.entries.push({
                depth: name.length - name.trimStart().length,
                name: name.trim(),
                isDirectory: true,
                size: 0
            });
            return;
        }
        const free = parseSize(line, "Free");
        if (free !== undefined) {
            this.freeBytes = free;
            this.totalBytes = parseSize(line, "Total");
            const type = line.match(/^\/(spiffs|littlefs)\b/);
            this.fileSystemType = type?.[1] as "spiffs" | "littlefs";
        }
    }

    /**
     * @returns every file and directory beneath the listed directory, with
     *          paths relative to it
     */
    tree(): { path: string; isDirectory: boolean; size: number }[] {
        const parents: string[] = [];
        return this.entries.map(({ depth, name, isDirectory, size }) => {
            parents.length = depth;
            const path = [...parents, name].join("/");
            if (isDirectory) {
                parents[depth] = name;
            }
            return { path, isDirectory, size };
        });
    }

    /**
     * @returns the files directly in the listed directory
     */
    result(): ControllerFile[] {
        return this.entries
            .filter((entry) => entry.depth === 0 && !entry.isDirectory)
            .map((entry) => ({
                id: entry.name,
                name: entry.name,
                size: entry.size
            }));
    }

    /**
     * @returns the directories directly in the listed directory, with size
     *          set to the total size of the files anywhere beneath them
     */
    directories(): ControllerFile[] {
        const dirs: ControllerFile[] = [];
        let current: ControllerFile | undefined;
        for (const entry of this.entries) {
            if (entry.depth === 0) {
                current = entry.isDirectory
                    ? { id: entry.name, name: entry.name, size: 0 }
                    : undefined;
                if (current) {
                    dirs.push(current);
                }
            } else if (current && !entry.isDirectory) {
                current.size += entry.size;
            }
        }
        return dirs;
    }
}
