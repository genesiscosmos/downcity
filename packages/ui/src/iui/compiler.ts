/**
 * IUI 文档入口。按行识别 Markdown 和围栏，JSX 边界由 Babel 确认。
 * 每次只编译当前源码中已完成的块，不执行代码，也不持有预览实例的状态。
 */
import { parseExpression, type ParseError, type ParserOptions } from "@babel/parser";
import { IuiEmitter } from "./compiler/emit.ts";

/** 编译结果同时供隔离运行时渲染和发布端核对提交意图。 */
type CompiledIui = {
  /** 可由 QuickJS 求值的函数表达式，接收节点构造器和状态访问器。 */
  program: string;
  /** 按源码顺序收集的所有 Submit 静态标签，包含条件分支中的声明。 */
  submissions: string[];
  /** 静态按钮清单，供宿主核对正式来源。 */
  actions: import("./types").IUIButtonAction[];
  /** Unique literal image sources, including conditional branches, for host authorization. */
  images: string[];
};

const parser_options: ParserOptions = {
  sourceType: "script",
  strictMode: true,
  plugins: ["jsx"],
  createParenthesizedExpressions: true,
  createImportExpressions: true,
  attachComment: false,
};

const fence_open = /^ {0,3}(`{3,}|~{3,})(.*)$/;
// 保留 Markdown 的 <https://...> 和 <user@example.com> 自动链接。
const jsx_open = /^ {0,3}<(?:[A-Za-z][\w.-]*(?=[\s/>]|$)|[/>]|$)/;
const source_limit = 128 * 1024;
const block_limit = 512;
// 多行 JSX 可能有多个看似结束的行，按实际送进解析器的累计字符数限制重试。
const jsx_parse_budget = 2 * 1024 * 1024;

/** 流式模式仅发布完整节点、闭合的代码块和已结束的 Markdown 段落。 */
export function compile_iui(source: string, streaming = false): CompiledIui {
  return finish(compile_blocks(normalize(source), streaming).complete);
}

/** 每个 Worker 只保存上一次成功预览。发布时丢弃快照，按完整文档重新校验。 */
export function create_stream_compiler(): (source: string, streaming: boolean) => CompiledIui {
  let preview: ReturnType<typeof compile_blocks> | undefined;
  return (source, streaming) => {
    if (!streaming) {
      preview = undefined;
      return compile_iui(source, false);
    }
    const text = normalize(source);
    if (preview?.text === text) return finish(preview.complete);
    let prefix: Prefix | undefined;
    if (preview && text.startsWith(preview.text)) {
      // 末行的 JSX 或结束围栏只有遇到换行才稳定；同一行追加时撤回整个末块。
      prefix = text[preview.text.length] === "\n" ? preview.complete : preview.stable;
    }
    const next = compile_blocks(text, true, prefix);
    const result = finish(next.complete, preview?.complete.program);
    preview = next;
    return result;
  };
}

function normalize(source: string): string {
  if (source.length > source_limit) throw new RangeError("IUI source is too large");
  return source.replace(/\r\n?/g, "\n");
}

/** 完整块边界上的文档快照。未闭合块的试解析不计入下一轮的已用预算。 */
type Prefix = {
  /** 下一块从此行开始扫描，包含尚未确认的段落及围栏。 */
  cursor: number;
  /** 扣除所有已完成 JSX 块的候选解析开销后剩余的字符数。 */
  budget: number;
  /** 同一文档的节点预算、图片来源及提交标签。 */
  emitter: IuiEmitter;
  /** 按出现顺序拼接到同一词法作用域的脚本。 */
  scripts: string[];
  /** 按展示顺序排列的根表达式。 */
  roots: string[];
  /** 仅在组合程序通过纯 JS 解析后保存。 */
  program?: string;
};

function compile_blocks(text: string, streaming: boolean, prefix?: Prefix) {
  const lines = text.split("\n");
  let doc: Prefix = prefix ?? { cursor: 0, budget: jsx_parse_budget, emitter: new IuiEmitter(), scripts: [], roots: [] };
  let { cursor, budget } = doc;
  let stable: Prefix | undefined;

  // 首次写入才复制快照。保留末行之前的版本，解析或校验失败时也不会污染上次预览。
  function begin_block() {
    if (streaming && cursor === lines.length) stable = doc;
    if (doc === prefix || doc === stable) {
      doc = { cursor, budget, emitter: doc.emitter.fork(), scripts: [...doc.scripts], roots: [...doc.roots] };
    }
    doc.cursor = cursor;
    doc.budget = budget;
  }

  while (cursor < lines.length) {
    const line = lines[cursor];
    if (!line.trim()) {
      cursor++;
      continue;
    }
    if (doc.roots.length + doc.scripts.length >= block_limit) throw new RangeError("Too many IUI blocks");
    const start = cursor;
    const fence = fence_open.exec(line);
    if (fence) {
      const marker = fence[1];
      const info = fence[2].trim();
      const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*$`);
      cursor++;
      while (cursor < lines.length && !closing.test(lines[cursor])) cursor++;
      if (cursor === lines.length) {
        if (streaming) break;
        throw new SyntaxError(`Unclosed code fence at line ${start + 1}`);
      }
      cursor++;
      begin_block();
      if (info === "iui-js") {
        doc.scripts.push(doc.emitter.script(lines.slice(start + 1, cursor - 1).join("\n"), parser_options));
      } else {
        // 示例中的 JSX 和嵌套围栏都是原文，不能变为可执行块。
        doc.roots.push(markdown(lines.slice(start, cursor)));
      }
      continue;
    }

    if (jsx_open.test(line)) {
      let failure: SyntaxError | undefined;
      let element: ReturnType<typeof parseExpression> | undefined;
      let length = -1;
      let jsx = "";
      while (cursor < lines.length) {
        const candidate = lines[cursor++];
        length += candidate.length + 1;
        if (!candidate.trimEnd().endsWith(">")) continue;
        budget -= length;
        if (budget < 0) throw new RangeError("IUI JSX is too complex");
        jsx = lines.slice(start, cursor).join("\n");
        try {
          element = parseExpression(jsx, parser_options);
          break;
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
          // 到达输入末尾或词法单元未闭合时，下一行可能补全它。错配标签等错误立即报告。
          const { pos, reasonCode: reason } = error as ParseError;
          if (pos < jsx.length && !reason.startsWith("Unterminated")) throw error;
          failure = error;
        }
      }
      if (!element) {
        if (streaming) break;
        throw failure ?? new SyntaxError(`Incomplete JSX at line ${start + 1}`);
      }
      if (element.type !== "JSXElement") throw new SyntaxError("Expected an IUI component");
      begin_block();
      // 仅隔离根表达式求值，子节点错误由所在根统一处理。
      const root = doc.emitter.element(jsx, element, 0, "document");
      doc.roots.push(`(()=>{try{return ${root}}catch{return iui_node("Invalid",{})}})()`);
      continue;
    }

    // 空行分隔普通段落，保留缩进、行内换行和 Markdown 行尾空格。
    cursor++;
    while (cursor < lines.length && lines[cursor].trim() && !fence_open.test(lines[cursor])) cursor++;
    // 单个末尾换行还不能确认段落结束，下一行可能仍属于同一段。
    if (streaming && cursor >= lines.length - 1 && !lines[cursor]?.trim()) break;
    begin_block();
    doc.roots.push(markdown(lines.slice(start, cursor)));
  }

  return { text, stable: stable ?? doc, complete: doc };
}

/** 不重复解析未变化的程序，也不向调用方暴露可变的快照清单。 */
function finish(doc: Prefix, verified_program?: string): CompiledIui {
  if (doc.program === undefined) {
    const program = `(function(iui_node, iui_state){\n"use strict";\n${doc.scripts.join("\n;\n")}\n;return [${doc.roots.join(",")}];\n})`;
    // 各围栏共享词法作用域。再次按纯 JS 解析，捕获跨块重名和无效的拼接结果。
    if (program !== verified_program) parseExpression(program, { sourceType: "script" });
    doc.program = program;
  }
  return { program: doc.program, actions: [...doc.emitter.actions], submissions: [...doc.emitter.submissions], images: [...doc.emitter.images] };
}

/** Markdown 始终作为字符串传给宿主，不参与表达式求值。 */
function markdown(lines: string[]): string {
  return `iui_node("Markdown",{},${JSON.stringify(lines.join("\n"))})`;
}

/** Prompt signatures come from the same catalog as JSX validation. */
export { iui_signatures } from "./catalog";
