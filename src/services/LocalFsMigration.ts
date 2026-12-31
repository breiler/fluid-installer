// FluidNC releases after v4.1.1 cannot read SPIFFS.  Upgrading a controller
// whose local filesystem is SPIFFS means copying the files to the browser,
// flashing, formatting as LittleFS and copying them back.

import { FormatLocalFsCommand } from "./controllerservice/commands/FormatLocalFsCommand";
import { ListFilesCommand } from "./controllerservice/commands/ListFilesCommand";
import { MakeDirectoryCommand } from "./controllerservice/commands/MakeDirectoryCommand";
import type { ControllerService } from "./controllerservice/ControllerService";

type Controller = Pick<
    ControllerService,
    "send" | "downloadFile" | "uploadFile"
>;

export type LocalFsBackup = {
    files: { path: string; data: Buffer }[];
    directories: string[];
};

const LAST_SPIFFS_VERSION = [4, 1, 1];
const BLOCK_SIZE = 4096; // LittleFS block size on FluidNC
const PREFIX = "/localfs/";

/**
 * @returns true if the named release (like "v4.2.0-pre1") cannot read SPIFFS
 */
export const dropsSpiffs = (releaseName: string): boolean => {
    const match = releaseName?.match(/(\d+)\.(\d+)\.(\d+)/);
    if (!match) {
        return false;
    }
    for (let i = 0; i < 3; i++) {
        const difference = +match[i + 1] - LAST_SPIFFS_VERSION[i];
        if (difference !== 0) {
            return difference > 0;
        }
    }
    return false;
};

export const listLocalFs = async (
    controller: Controller
): Promise<ListFilesCommand> => {
    const command = await controller.send(new ListFilesCommand(), 5000);
    if (command.freeBytes === undefined) {
        throw new Error("Could not list the local filesystem");
    }
    return command;
};

/**
 * Checks that files will fit on a LittleFS filesystem.  The SPIFFS capacity
 * is less than the partition size, so this errs towards refusing.
 *
 * @param sizes sizes of all the files to be stored
 */
export const fitsInLittleFs = (
    sizes: number[],
    directoryCount: number,
    capacity: number
): boolean => {
    const fileBytes = sizes.reduce(
        (sum, size) => sum + Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE,
        0
    );
    // Two blocks for the superblock and two for each directory
    return fileBytes + (1 + directoryCount) * 2 * BLOCK_SIZE <= capacity;
};

/**
 * Copies every file on the local filesystem into memory.  Throws unless each
 * one arrives with the size that the controller listed.
 */
export const backupLocalFs = async (
    controller: Controller,
    onLog: (message: string) => void
): Promise<LocalFsBackup> => {
    const tree = (await listLocalFs(controller)).tree();
    const backup: LocalFsBackup = {
        files: [],
        directories: tree.filter((e) => e.isDirectory).map((e) => e.path)
    };

    // SPIFFS has no real directories, so the listing can show nested files
    // under their bare names.  Two that look the same cannot be told apart.
    if (new Set(tree.map((e) => e.path)).size !== tree.length) {
        throw new Error("Two files are listed with the same name");
    }

    for (const { path, size } of tree.filter((e) => !e.isDirectory)) {
        onLog("Backing up " + path + "\n");
        // XModem cannot start a transfer of an empty file
        const data =
            size === 0
                ? Buffer.alloc(0)
                : await controller.downloadFile(PREFIX + path);
        // XModem pads with Ctrl-Z, so a file that really ends with one
        // comes back short
        if (data.length !== size) {
            throw new Error(
                `${path} is ${size} bytes but ${data.length} were received`
            );
        }
        backup.files.push({ path, data });
    }
    return backup;
};

/**
 * Formats the local filesystem, which erases it, then copies the backup to it.
 */
export const restoreLocalFs = async (
    controller: Controller,
    backup: LocalFsBackup,
    onLog: (message: string) => void
): Promise<void> => {
    onLog("Formatting the local filesystem\n");
    const format = await controller.send(new FormatLocalFsCommand(), 60000);
    if (format.error) {
        throw new Error("Could not format the filesystem: " + format.error);
    }
    if ((await listLocalFs(controller)).fileSystemType !== "littlefs") {
        throw new Error("The local filesystem is not LittleFS after format");
    }

    // Parents are listed before their children
    for (const directory of backup.directories) {
        await controller.send(
            new MakeDirectoryCommand("/localfs/", directory),
            5000
        );
    }
    for (const { path, data } of backup.files) {
        onLog("Restoring " + path + "\n");
        await controller.uploadFile(PREFIX + path, data);
    }

    const restored = new Map(
        (await listLocalFs(controller))
            .tree()
            .map((entry) => [entry.path, entry.size])
    );
    const bad = backup.files.filter(
        (file) => restored.get(file.path) !== file.data.length
    );
    if (bad.length) {
        throw new Error(
            "Not restored correctly: " + bad.map((f) => f.path).join(", ")
        );
    }
};
