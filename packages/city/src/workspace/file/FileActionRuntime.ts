/**
 * 文件 action 运行时。
 *
 * 关键点（中文）
 * - 三个 action 共用项目根目录校验、编码识别和结构化错误协议。
 * - write/edit 都通过同目录临时文件实现原子替换。
 * - edit 的全部匹配基于原始文件，并从后向前一次应用。
 */

import { constants, lstat, mkdir, open, readFile } from "node:fs/promises";
import path from "node:path";
import { read_image_dimensions, image_header_bytes, type ImageDimensions } from "@downcity/type/workspace";
import type { FileActionContext } from "@/types/workspace/FileAction.js";
import type {
  EditFileToolInput,
  EditFileToolResult,
  FileEditDetail,
  FileToolActionRequest,
  FileToolActionResult,
  ReadFileToolInput,
  ReadFileToolResult,
  WriteFileToolInput,
  WriteFileToolResult,
} from "@downcity/type/workspace";
import type {
  WorkspaceFileMutationObserver,
  WorkspaceFileMutationState,
} from "@downcity/type/workspace";
import { resolve_file_tool_path } from "@/workspace/file/FilePathPolicy.js";
import { FileToolRuntimeError, to_file_tool_failure } from "@/workspace/file/FileToolError.js";
import {
  count_text_lines,
  create_file_sha256,
  decode_text_file,
  detect_file_mime_type,
  detect_image_file_mime_type,
  encode_text_file,
  is_binary_file,
  normalize_text_to_lf,
} from "@/workspace/file/FileEncoding.js";
import { write_file_atomically } from "@/workspace/file/FileAtomicWriter.js";
import { with_file_action_lock } from "./FileActionLock.js";
import { expected_file_version, observe_file_version } from "@downcity/type/workspace";
import { read_file_tool_input_schema, edit_file_tool_input_schema, write_file_tool_input_schema } from "@/workspace/tool/FileToolSchemas.js";
import { read_text_window, file_read_version, MAX_TEXT_WINDOW_BYTES } from "./FileReadWindow.js";

const DEFAULT_READ_LINES = 500;
const MAX_READ_LINES = 2_000;
const MAX_READ_OUTPUT_BYTES = MAX_TEXT_WINDOW_BYTES;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_WRITE_BYTES = 1024 * 1024;
const MAX_EDITS = 10;
const MAX_OLD_TEXT_CHARS = 10_000;
const MAX_NEW_TEXT_CHARS = 50_000;
const MAX_MUTATION_TEXT_BYTES = 2 * 1024 * 1024;

/** 构造不存在文件的稳定修改状态。 */
function missing_file_state(): WorkspaceFileMutationState {
  return Object.freeze({ exists: false });
}

/** 从已读取字节和既有内容哈希构造受大小约束的文件修改状态。 */
function existing_file_state(
  buffer: Buffer,
  sha256 = create_file_sha256(buffer),
): WorkspaceFileMutationState {
  if (buffer.byteLength > MAX_MUTATION_TEXT_BYTES || is_binary_file(buffer)) {
    return Object.freeze({ exists: true, sha256 });
  }
  return Object.freeze({
    exists: true,
    sha256,
    content: decode_text_file(buffer).content,
  });
}

/** 在不扩大 write 既有资源上限的前提下读取修改前状态。 */
async function capture_existing_file_state(
  file_path: string,
): Promise<WorkspaceFileMutationState> {
  const metadata = await lstat(file_path);
  if (metadata.size > MAX_MUTATION_TEXT_BYTES) {
    return Object.freeze({ exists: true });
  }
  return existing_file_state(await readFile(file_path));
}

/** 修改已经提交后通知观察器；观察失败不能把成功写入伪装为 Tool 失败。 */
function publish_file_mutation(
  observer: WorkspaceFileMutationObserver | undefined,
  input: {
    file_path: string;
    before: WorkspaceFileMutationState;
    after: WorkspaceFileMutationState;
  },
): void {
  try {
    observer?.on_file_mutation(Object.freeze({
      file_path: input.file_path,
      before: input.before,
      after: input.after,
    }));
  } catch {
    // 文件已经完成原子提交，辅助观测失败不能改变真实执行结果。
  }
}

/** 判断文件是否存在。 */
async function file_exists(file_path: string): Promise<boolean> {
  try {
    await lstat(file_path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** 删除也视为版本变化；只把不存在映射为空，权限等错误仍原样失败。 */
async function current_file_version(file_path: string): Promise<string | undefined> {
  try { return file_read_version(await lstat(file_path)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** 在内存读取前限制单文件大小。 */
async function read_limited_file(file_path: string): Promise<Buffer> {
  const metadata = await lstat(file_path);
  if (metadata.size > MAX_FILE_BYTES) {
    throw new FileToolRuntimeError({
      error_code: "file_too_large",
      message: `File exceeds ${MAX_FILE_BYTES} byte processing limit: ${file_path}`,
      file_path,
    });
  }
  return await readFile(file_path);
}

/** 把文本拆为稳定的逻辑行。 */
function split_text_lines(content: string): string[] {
  if (content.length === 0) return [];
  const normalized = normalize_text_to_lf(content);
  const lines = normalized.split("\n");
  if (normalized.endsWith("\n")) lines.pop();
  return lines;
}

/** 执行文件读取。 */
async function read_file_action(
  context: FileActionContext,
  input: ReadFileToolInput,
): Promise<ReadFileToolResult> {
  let file_path = "";
  try {
    // SDK 直调也使用同一 schema，旧字段与混合范围不能被静默忽略。
    const parsed = read_file_tool_input_schema.safeParse(input);
    if (!parsed.success) throw new FileToolRuntimeError({ error_code: "invalid_path", message: `Invalid read input: ${parsed.error.message}` });
    input = parsed.data;
    const range = input.range;
    const resolved = await resolve_file_tool_path({
      root_path: context.root_path,
      file_path: input.file_path,
      allow_missing: false,
      ...(context.mounts ? { mounts: context.mounts } : {}),
    });
    file_path = resolved.file_path;
    context.abort_signal?.throwIfAborted();
    const file = await open(file_path, constants.O_RDONLY | constants.O_NOFOLLOW);
    let metadata;
    const head = Buffer.alloc(512);
    let head_bytes = 0;
    let image_dimensions: ImageDimensions | undefined;
    try {
      metadata = await file.stat();
      head_bytes = (await file.read(head, 0, head.length, 0)).bytesRead;
      const header = head.subarray(0, head_bytes);
      const header_image_type = detect_image_file_mime_type(header);
      if (header_image_type) {
        image_dimensions = read_image_dimensions(header);
        if (!image_dimensions && (header_image_type === "image/jpeg" || header_image_type === "image/webp")) {
          context.abort_signal?.throwIfAborted();
          const extended = Buffer.alloc(Math.min(metadata.size, image_header_bytes));
          const result = await file.read(extended, 0, extended.length, 0);
          image_dimensions = read_image_dimensions(extended.subarray(0, result.bytesRead));
        }
      }
      if (file_read_version(await file.stat()) !== file_read_version(metadata)) {
        throw new FileToolRuntimeError({ error_code: "file_changed", message: "File changed while reading its header", file_path });
      }
    } finally { await file.close(); }
    const file_version = file_read_version(metadata);
    if (range?.expected_version && range.expected_version !== file_version) {
      throw new FileToolRuntimeError({ error_code: "file_changed", message: "File changed; restart reading", file_path });
    }
    const sample = head.subarray(0, head_bytes);
    const detected_image = detect_image_file_mime_type(sample);
    const detected_mime = detected_image ?? (sample.subarray(0, 5).toString("ascii") === "%PDF-" ? "application/pdf" : detect_file_mime_type(file_path));
    if (detected_image || detected_mime === "application/pdf" || is_binary_file(sample)) {
      return { success: true, file_path, total_bytes: metadata.size, total_lines: 0, start_line: 0, end_line: -1,
        content: "", truncated: false, type: detected_image ? "image" : "binary", file_version,
        ...(image_dimensions ? { image_width: image_dimensions.width, image_height: image_dimensions.height } : {}),
        ...(detected_mime ? { mime_type: detected_mime } : {}) };
    }
    if (range?.type === "bytes" || metadata.size > MAX_TEXT_WINDOW_BYTES) return await read_text_window(file_path, input, context.abort_signal);
    // 小文件也有界读取，不能依赖 stat 后文件大小保持不变。
    const small_file = await open(file_path, constants.O_RDONLY | constants.O_NOFOLLOW);
    let buffer: Buffer;
    try {
      const bytes = Buffer.alloc(MAX_TEXT_WINDOW_BYTES + 1);
      let size = 0;
      while (size < bytes.length) {
        context.abort_signal?.throwIfAborted();
        const result = await small_file.read(bytes, size, bytes.length - size, null);
        if (!result.bytesRead) break;
        size += result.bytesRead;
      }
      if (file_read_version(await small_file.stat()) !== file_version) {
        throw new FileToolRuntimeError({ error_code: "file_changed", message: "File changed; restart reading", file_path });
      }
      buffer = bytes.subarray(0, size);
    } finally { await small_file.close(); }
    const total_bytes = buffer.byteLength;
    const sha256 = create_file_sha256(buffer);
    const mime_type = detect_file_mime_type(file_path);
    const decoded = decode_text_file(buffer);
    const lines = split_text_lines(decoded.content);
    const total_lines = lines.length;
    const offset = range?.offset ?? 0;
    const limit = Math.min(
      MAX_READ_LINES,
      range?.type === "lines" ? range.limit ?? DEFAULT_READ_LINES : DEFAULT_READ_LINES,
    );
    const selected_lines: string[] = [];
    let output_bytes = 0;
    const requested_end = Math.min(total_lines, offset + limit);
    for (let index = offset; index < requested_end; index += 1) {
      const line = lines[index] ?? "";
      const separator_bytes = selected_lines.length > 0 ? 1 : 0;
      const line_bytes = Buffer.byteLength(line, "utf8") + separator_bytes;
      if (selected_lines.length === 0 && line_bytes > MAX_READ_OUTPUT_BYTES) return await read_text_window(file_path, input, context.abort_signal);
      if (output_bytes + line_bytes > MAX_READ_OUTPUT_BYTES) break;
      selected_lines.push(line);
      output_bytes += line_bytes;
    }

    const start_line = offset;
    const end_line = selected_lines.length > 0
      ? offset + selected_lines.length - 1
      : offset - 1;
    const truncated = end_line + 1 < total_lines;
    return {
      success: true,
      file_path,
      total_bytes,
      total_lines,
      start_line,
      end_line,
      content: selected_lines.join("\n"),
      file_version,
      truncated,
      ...(truncated ? { next_offset: end_line + 1 } : {}),
      type: "text",
      ...(mime_type ? { mime_type } : {}),
      encoding: decoded.encoding,
      sha256,
    };
  } catch (error) {
    return to_file_tool_failure(error, file_path || undefined);
  }
}

/** 执行文件写入。 */
async function write_file_action(
  context: FileActionContext,
  input: WriteFileToolInput,
): Promise<WriteFileToolResult> {
  let file_path = "";
  try {
    const resolved = await resolve_file_tool_path({
      root_path: context.root_path,
      file_path: input.file_path,
      allow_missing: true,
      ...(context.mounts ? { mounts: context.mounts } : {}),
    });
    file_path = resolved.file_path;
    const normalized_content = normalize_text_to_lf(input.content);
    const content = Buffer.from(normalized_content, "utf8");
    if (content.byteLength > MAX_WRITE_BYTES) {
      throw new FileToolRuntimeError({
        error_code: "content_too_large",
        message: `Write content exceeds ${MAX_WRITE_BYTES} bytes`,
        file_path,
      });
    }
    const existed = await file_exists(file_path);
    if (existed && input.overwrite !== true) {
      throw new FileToolRuntimeError({
        error_code: "file_exists",
        message: `File already exists; pass overwrite=true to replace it: ${file_path}`,
        file_path,
      });
    }
    const previous_version = existed ? file_read_version(await lstat(file_path)) : undefined;
    if (existed && (!input.expected_version || input.expected_version !== previous_version)) throw changed_file(file_path);
    if (!existed && input.expected_version) throw changed_file(file_path);
    const before = existed
      ? await capture_existing_file_state(file_path)
      : missing_file_state();
    const mode = existed ? (await lstat(file_path)).mode & 0o7777 : undefined;
    await mkdir(path.dirname(file_path), { recursive: true });
    const file_version = await write_file_atomically({
      file_path,
      content,
      before_commit: async () => {
        context.abort_signal?.throwIfAborted();
        if (previous_version !== await current_file_version(file_path)) throw changed_file(file_path);
      },
      overwrite: existed,
      ...(typeof mode === "number" ? { mode } : {}),
    });
    const sha256 = create_file_sha256(content);
    publish_file_mutation(context.mutation_observer, {
      file_path,
      before,
      after: existing_file_state(content, sha256),
    });
    return {
      success: true,
      file_path,
      file_version,
      bytes_written: content.byteLength,
      lines_written: count_text_lines(normalized_content),
      overwritten: existed,
      timestamp: new Date().toISOString(),
      sha256,
    };
  } catch (error) {
    return to_file_tool_failure(error, file_path || undefined);
  }
}

/** 返回字面量在文本中的全部起始位置，包含潜在重叠匹配。 */
function find_literal_matches(content: string, target: string): number[] {
  const matches: number[] = [];
  let cursor = 0;
  while (cursor <= content.length - target.length) {
    const position = content.indexOf(target, cursor);
    if (position < 0) break;
    matches.push(position);
    cursor = position + 1;
  }
  return matches;
}

/** 识别原文件使用的主要换行符。 */
function detect_text_eol(content: string): "\n" | "\r\n" | "\r" {
  if (content.includes("\r\n")) return "\r\n";
  if (content.includes("\r")) return "\r";
  return "\n";
}

/** 把编辑文本适配为原文件的主要换行符。 */
function normalize_edit_eol(content: string, eol: "\n" | "\r\n" | "\r"): string {
  return normalize_text_to_lf(content).replace(/\n/g, eol);
}

/** 计算字符位置对应的 0-based 行号。 */
function resolve_line_number(content: string, position: number): number {
  return count_text_lines(content.slice(0, position));
}

/** 执行文件精确编辑。 */
async function edit_file_action(
  context: FileActionContext,
  input: EditFileToolInput,
): Promise<EditFileToolResult> {
  let file_path = "";
  try {
    const resolved = await resolve_file_tool_path({
      root_path: context.root_path,
      file_path: input.file_path,
      allow_missing: false,
      ...(context.mounts ? { mounts: context.mounts } : {}),
    });
    file_path = resolved.file_path;
    if (!Array.isArray(input.edits) || input.edits.length === 0) {
      throw new FileToolRuntimeError({
        error_code: "no_edits",
        message: "edits must contain at least one operation",
        file_path,
      });
    }
    if (input.edits.length > MAX_EDITS) {
      throw new FileToolRuntimeError({
        error_code: "too_many_edits",
        message: `A single edit call supports at most ${MAX_EDITS} operations`,
        file_path,
      });
    }
    for (const edit of input.edits) {
      if (
        edit.old_text.length === 0 ||
        edit.old_text.length > MAX_OLD_TEXT_CHARS ||
        edit.new_text.length > MAX_NEW_TEXT_CHARS
      ) {
        throw new FileToolRuntimeError({
          error_code: "edit_too_large",
          message: `Each old_text must contain 1-${MAX_OLD_TEXT_CHARS} characters and new_text at most ${MAX_NEW_TEXT_CHARS} characters`,
          file_path,
        });
      }
    }

    const previous_version = file_read_version(await lstat(file_path));
    if (!input.expected_version || input.expected_version !== previous_version) throw changed_file(file_path);
    const buffer = await read_limited_file(file_path);
    if (await current_file_version(file_path) !== previous_version) throw changed_file(file_path);
    if (is_binary_file(buffer)) {
      throw new FileToolRuntimeError({
        error_code: "binary_file",
        message: `Cannot edit a binary file: ${file_path}`,
        file_path,
      });
    }
    const previous_sha256 = create_file_sha256(buffer);
    const decoded = decode_text_file(buffer);
    const original_content = decoded.content;
    const eol = detect_text_eol(original_content);
    const matches = input.edits.map((edit, index) => {
      const old_text = normalize_edit_eol(edit.old_text, eol);
      const new_text = normalize_edit_eol(edit.new_text, eol);
      const positions = find_literal_matches(original_content, old_text);
      const detail: FileEditDetail = {
        index,
        status:
          positions.length === 0
            ? "not_found"
            : positions.length > 1
              ? "duplicate"
              : "applied",
        match_count: positions.length,
        ...(positions.length === 1
          ? { line_start: resolve_line_number(original_content, positions[0]) }
          : {}),
      };
      return {
        index,
        old_text,
        new_text,
        start: positions[0] ?? -1,
        end: positions.length === 1 ? positions[0] + old_text.length : -1,
        detail,
      };
    });
    const invalid_match = matches.find((item) => item.detail.status !== "applied");
    if (invalid_match) {
      throw new FileToolRuntimeError({
        error_code:
          invalid_match.detail.status === "duplicate"
            ? "duplicate_match"
            : "not_found",
        message:
          invalid_match.detail.status === "duplicate"
            ? `edits[${invalid_match.index}].old_text matched ${invalid_match.detail.match_count} times`
            : `edits[${invalid_match.index}].old_text was not found`,
        file_path,
        details: matches.map((item) => item.detail),
      });
    }

    const sorted_matches = [...matches].sort((left, right) => left.start - right.start);
    for (let index = 0; index < sorted_matches.length - 1; index += 1) {
      if (sorted_matches[index].end > sorted_matches[index + 1].start) {
        throw new FileToolRuntimeError({
          error_code: "overlapping_edits",
          message: "Edit regions overlap; merge nearby changes into one edit",
          file_path,
          details: matches.map((item) => item.detail),
        });
      }
    }

    let next_content = original_content;
    for (const match of [...sorted_matches].reverse()) {
      next_content =
        next_content.slice(0, match.start) +
        match.new_text +
        next_content.slice(match.end);
    }
    const next_buffer = encode_text_file(next_content, decoded.encoding);
    if (next_buffer.byteLength > MAX_FILE_BYTES) {
      throw new FileToolRuntimeError({
        error_code: "content_too_large",
        message: `Edited file exceeds ${MAX_FILE_BYTES} bytes`,
        file_path,
      });
    }
    const mode = (await lstat(file_path)).mode & 0o7777;
    const file_version = await write_file_atomically({
      file_path,
      content: next_buffer,
      before_commit: async () => {
        context.abort_signal?.throwIfAborted();
        if (await current_file_version(file_path) !== previous_version) throw changed_file(file_path);
      },
      overwrite: true,
      mode,
    });
    const sha256 = create_file_sha256(next_buffer);
    publish_file_mutation(context.mutation_observer, {
      file_path,
      before: existing_file_state(buffer, previous_sha256),
      after: existing_file_state(next_buffer, sha256),
    });
    return {
      success: true,
      file_path,
      file_version,
      applied: matches.length,
      details: matches.map((item) => item.detail),
      new_total_lines: count_text_lines(next_content),
      previous_sha256,
      sha256,
    };
  } catch (error) {
    return to_file_tool_failure(error, file_path || undefined);
  }
}

/** 版本冲突始终要求重新读取，不能通过覆盖写入绕过。 */
function changed_file(file_path: string): FileToolRuntimeError {
  return new FileToolRuntimeError({ error_code: "file_changed", file_path,
    message: "File version is missing or changed. Read this file again, review its current content, then retry the edit with the latest version. Do not overwrite to bypass this conflict." });
}

/** 同路径工具读写在同一锁中完成，并只登记本次实际返回的版本。 */
export async function run_file_action(context: FileActionContext, request: FileToolActionRequest): Promise<FileToolActionResult> {
  let file_path = request.input.file_path;
  try {
    const schema = request.action === "read" ? read_file_tool_input_schema : request.action === "write" ? write_file_tool_input_schema : edit_file_tool_input_schema;
    const parsed = schema.safeParse(request.input);
    if (!parsed.success) throw new FileToolRuntimeError({ error_code: "invalid_path", message: parsed.error.message });
    const resolved = await resolve_file_tool_path({ root_path: context.root_path, file_path,
      allow_missing: request.action === "write", mounts: context.mounts });
    file_path = resolved.file_path;
    return await with_file_action_lock(file_path, async () => {
      const key = `local:${file_path}`;
      try {
        // 排队期间路径可能发生变化，再次验证边界与锁身份。
        const current = await resolve_file_tool_path({ root_path: context.root_path, file_path: request.input.file_path,
          allow_missing: request.action === "write", mounts: context.mounts });
        if (current.file_path !== file_path) throw changed_file(file_path);
        context.abort_signal?.throwIfAborted();
        let result: FileToolActionResult;
        if (request.action === "read") result = await read_file_action(context, request.input);
        else {
          const expected_version = expected_file_version(context.observed_versions, key, request.input.expected_version);
          if (request.input.expected_version && !expected_version) throw changed_file(file_path);
          result = request.action === "write"
            ? await write_file_action(context, { ...request.input, expected_version })
            : await edit_file_action(context, { ...request.input, expected_version });
        }
        if (!result.success && result.error_code === "file_changed") context.observed_versions?.delete(key);
        if (result.success && result.file_version) {
          if (result.file_path !== file_path) throw changed_file(file_path);
          if (await current_file_version(file_path) !== result.file_version) throw changed_file(file_path);
          observe_file_version(context.observed_versions, key, result.file_version);
        }
        return result;
      } catch (error) {
        if (error instanceof FileToolRuntimeError && error.error_code === "file_changed") context.observed_versions?.delete(key);
        throw error;
      }
    }, context.abort_signal);
  } catch (error) { return to_file_tool_failure(error, file_path); }
}
