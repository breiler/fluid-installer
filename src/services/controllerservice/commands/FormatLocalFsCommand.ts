import { Command } from "./Command";

export class FormatLocalFsCommand extends Command {
    // The error line, if the controller could not format the filesystem
    error: string | undefined;

    constructor() {
        super("$LocalFS/Format");
    }

    onError(error: string) {
        this.error = error;
        super.onError(error);
    }
}
