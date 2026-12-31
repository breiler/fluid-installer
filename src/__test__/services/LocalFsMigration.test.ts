import { test, expect } from "@jest/globals";
import {
    backupLocalFs,
    dropsSpiffs,
    fitsInLittleFs,
    restoreLocalFs
} from "../../services/LocalFsMigration";
import { createZip } from "../../utils/zip";

// A controller holding files in memory, answering the commands used here
const fakeController = (initial: Record<string, string>, type = "spiffs") => {
    let fsType = type;
    const files = new Map(
        Object.entries(initial).map(([k, v]) => [k, Buffer.from(v)])
    );
    const calls: string[] = [];
    return {
        files,
        calls,
        send: async (command) => {
            calls.push(command.command);
            if (command.command === "$LocalFS/Format") {
                files.clear();
                fsType = "littlefs";
            } else if (command.command === "$LocalFS/List") {
                files.forEach((data, name) =>
                    command.onPushMsg(`FILE: ${name}|SIZE:${data.length}`)
                );
                command.onPushMsg(
                    `/${fsType} Free:100.00 KB Used:1.00 KB Total:169.00 KB`
                );
            }
            return command;
        },
        downloadFile: async (path: string) =>
            files.get(path.replace("/localfs/", "")),
        uploadFile: async (path: string, data: Buffer) => {
            files.set(path.replace("/localfs/", ""), data);
        }
    };
};

const ignore = () => {};

test("only releases after v4.1.1 drop SPIFFS", () => {
    expect(dropsSpiffs("v4.1.1")).toBe(false);
    expect(dropsSpiffs("v3.9.9")).toBe(false);
    expect(dropsSpiffs("v4.1.2-pre1")).toBe(true);
    expect(dropsSpiffs("v4.2.0")).toBe(true);
    expect(dropsSpiffs("v10.0.0")).toBe(true);
    expect(dropsSpiffs("nightly")).toBe(false);
});

test("files survive a backup, format and restore", async () => {
    const controller = fakeController({
        "config.yaml": "name: test",
        "empty.txt": ""
    });
    const backup = await backupLocalFs(controller, ignore);
    expect(controller.calls).not.toContain("$LocalFS/Format");

    await restoreLocalFs(controller, backup, ignore);
    expect(controller.calls).toContain("$LocalFS/Format");
    expect(controller.files.get("config.yaml").toString()).toBe("name: test");
    expect(controller.files.get("empty.txt").length).toBe(0);
});

test("backup fails if a file arrives short", async () => {
    const controller = fakeController({ "a.bin": "abc" });
    controller.downloadFile = async () => Buffer.from("ab");
    await expect(backupLocalFs(controller, ignore)).rejects.toThrow("a.bin");
});

test("restore fails if a file is not stored in full", async () => {
    const controller = fakeController({ "a.bin": "abc" });
    const backup = await backupLocalFs(controller, ignore);
    controller.uploadFile = async () => {};
    await expect(restoreLocalFs(controller, backup, ignore)).rejects.toThrow(
        "a.bin"
    );
});

test("fit allows for whole blocks and metadata", () => {
    expect(fitsInLittleFs([1, 1], 0, 4 * 4096)).toBe(true);
    expect(fitsInLittleFs([1, 4097], 0, 4 * 4096)).toBe(false);
    expect(fitsInLittleFs([1], 1, 4 * 4096)).toBe(false);
});

test("createZip writes the end record with the file count", () => {
    const zip = createZip([{ path: "a", data: Buffer.from("x") }]);
    const end = zip.subarray(zip.length - 22);
    expect(Array.from(end.subarray(0, 4))).toEqual([0x50, 0x4b, 5, 6]);
    expect(end[10]).toBe(1);
});
