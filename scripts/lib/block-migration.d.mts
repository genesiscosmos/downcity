/** Caller holds the exclusive root lease. Returns the backup directory. */
export function migrate_blocks(root: string, assert_layout: (root: string, collection: "powers" | "blocks") => void): string;
export function convert_copy(root: string): void;
