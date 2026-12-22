/** Agent TOML 的纯编解码。仅处理数据格式，导入白名单与审批策略属于各自宿主。 */
import { parse, stringify } from "smol-toml";

/** 主体指令独立放在表之前，使用多行基本字符串，保留缩进、首尾换行和反斜线。 */
export function encode_agent_document(fields: Record<string, unknown>, instructions?: string): string {
  if (Object.hasOwn(fields, "instructions")) throw new Error("Duplicate Agent instructions");
  const body = instructions === undefined ? "" : instructions.split("\n").map(line =>
    JSON.stringify(line).slice(1, -1).replaceAll("\x7f", "\\u007f"),
  ).join("\n");
  const header = instructions === undefined ? "" : `instructions = """\n${body}"""\n`;
  const document = header + stringify(fields);
  // TOML 不表示 null。写入前拒绝有损转换，已有文件保持原样。
  const parsed = decode_agent_document(document);
  if (parsed.instructions !== instructions) throw new Error("Invalid Agent instructions encoding");
  return document;
}

/** 解析不隐含权限，也不把缺失字段解释为旧文件回退。 */
export function decode_agent_document(text: string): Record<string, unknown> {
  const fields = parse(text);
  if (fields.instructions !== undefined && typeof fields.instructions !== "string") throw new Error("Invalid Agent instructions");
  return fields;
}
