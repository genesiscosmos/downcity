/** 只解析一份文件补丁。文件头和块内以连续正负号开头的源码分开处理。 */
type DiffRow =
  | {
      /** 相对原文的行类型。 */ type: "context" | "addition" | "removal";
      /** 已去掉标记的原始内容。 */ text: string;
      /** 修改前行号，新增行没有此值。 */ old_line?: number;
      /** 修改后行号，删除行没有此值。 */ new_line?: number;
    }
  | { /** 两个区块间省略的未修改内容。 */ type: "omitted"; /** 省略行数。 */ count: number }
  | { /** 二进制变化等非正文信息。 */ type: "meta"; /** 补丁中的原始说明。 */ text: string };

/** 从每个 hunk 的双侧行号开始计数，不把文件头或标记混进复制的正文。 */
export function parse_unified_diff(patch: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let old_line = 1;
  let new_line = 1;
  let previous_old_end = 0;
  let previous_new_end = 0;
  let in_hunk = false;
  for (const line of patch.split(/\r?\n/u)) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      in_hunk = true;
      const next_old = Number(hunk[1]);
      const next_new = Number(hunk[2]);
      const omitted = previous_old_end || previous_new_end
        ? Math.max(next_old - previous_old_end, next_new - previous_new_end)
        : Math.max(next_old - 1, next_new - 1);
      if (omitted > 0) rows.push({ type: "omitted", count: omitted });
      old_line = next_old;
      new_line = next_new;
      continue;
    }
    if (!in_hunk && (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("--- ") || line.startsWith("+++ "))) continue;
    if (line.startsWith("\\ No newline")) continue;
    if (line.startsWith("-")) {
      rows.push({ type: "removal", text: line.slice(1), old_line });
      old_line += 1;
    } else if (line.startsWith("+")) {
      rows.push({ type: "addition", text: line.slice(1), new_line });
      new_line += 1;
    } else if (line.startsWith(" ")) {
      rows.push({ type: "context", text: line.slice(1), old_line, new_line });
      old_line += 1;
      new_line += 1;
    } else if (line) {
      rows.push({ type: "meta", text: line });
    }
    previous_old_end = old_line;
    previous_new_end = new_line;
  }
  return rows;
}
