/**
 * 仅改写 Babel 已定位的状态调用和 JSX。其余 JavaScript 原样保留，
 * 因此字符串、模板、注释和控制流不需要第二套语法或代码生成器。
 */
import type { IUIButtonAction, IUIButtonValue } from "../types";
import { accepts_text, check_button, check_child, catalog, definition, item_limit } from "../catalog";
import { parse, type ParserOptions } from "@babel/parser";

type Statement = ReturnType<typeof parse>["program"]["body"][number];
type Expression = Extract<Statement, { type: "ExpressionStatement" }>["expression"];
type JsxElement = Extract<Expression, { type: "JSXElement" }>;
type Span = Pick<Expression, "start" | "end">;

/** 相对于当前 Babel 输入块的单个替换区间。 */
type Replacement = {
  /** 原文中从此 UTF-16 偏移量开始替换。 */
  start: number;
  /** 原文中保留此偏移量及之后的内容。 */
  end: number;
  /** 已转换的普通 JavaScript 片段。 */
  code: string;
};

/** 静态拒绝不匹配的字面量；变量、调用等表达式的结果由视图树校验器检查。 */
function literal_type(value: Expression): string | undefined {
  switch (value.type) {
    case "StringLiteral": case "TemplateLiteral": return "string";
    case "NumericLiteral": return "number";
    case "BooleanLiteral": return "boolean";
    case "ArrayExpression": return "array";
    case "ObjectExpression": return "object";
    case "ArrowFunctionExpression": case "FunctionExpression": return "function";
    case "NullLiteral": case "RegExpLiteral": case "BigIntLiteral":
    case "JSXElement": case "JSXFragment": return "unsupported";
  }
}

/** 从语法树读取纯 JSON；不执行表达式，也不让同名字段在生成 JavaScript 时互相覆盖。 */
function static_value(node: Expression, depth = 0): IUIButtonValue {
  if (depth > 16) throw new SyntaxError("Button action too deep");
  switch (node.type) {
    case "StringLiteral": case "BooleanLiteral": return node.value;
    case "NullLiteral": return null;
    case "NumericLiteral": if (Number.isFinite(node.value)) return node.value; break;
    case "UnaryExpression":
      if (node.operator === "-" && node.argument.type === "NumericLiteral" && Number.isFinite(node.argument.value)) {
        // JSON 传输会把 -0 写成 0，声明快照也必须持有相同的值。
        return node.argument.value === 0 ? 0 : -node.argument.value;
      }
      break;
    case "ArrayExpression": return node.elements.map(item => {
      if (!item || item.type === "SpreadElement") throw new SyntaxError("Expected static array elements");
      return static_value(item, depth + 1);
    });
    case "ObjectExpression": {
      const fields: Record<string, IUIButtonValue> = {};
      for (const prop of node.properties) {
        if (prop.type !== "ObjectProperty" || prop.computed || prop.shorthand
          || (prop.key.type !== "Identifier" && prop.key.type !== "StringLiteral")) throw new SyntaxError("Expected named static fields");
        const key = prop.key.type === "Identifier" ? prop.key.name : prop.key.value;
        if (Object.hasOwn(fields, key) || ["__proto__", "prototype", "constructor"].includes(key)) throw new SyntaxError("Invalid Button action key");
        fields[key] = static_value(prop.value as Expression, depth + 1);
      }
      return fields;
    }
  }
  throw new SyntaxError("Expected static Button action JSON");
}

/** 路由和输入都来自同一份静态声明，组件库不依赖宿主的 Block 目录。 */
function button_action(value: Extract<Expression, { type: "ObjectExpression" }>): Omit<IUIButtonAction, "label"> {
  const fields = static_value(value) as Record<string, IUIButtonValue>;
  const { block, action, input } = fields;
  const name = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/;
  if (Object.keys(fields).length !== 3 || typeof block !== "string" || !name.test(block)
    || typeof action !== "string" || !name.test(action) || !input || typeof input !== "object" || Array.isArray(input)) {
    throw new SyntaxError("Expected { block, action, input }");
  }
  if (new TextEncoder().encode(JSON.stringify(input)).length > 16384) throw new SyntaxError("Button action input too large");
  return { block, action, input };
}

/** 一份文档共用提交清单和复杂度预算，状态绑定仅在对应的 JS 块中有效。 */
export class IuiEmitter {
  readonly images = new Set<string>();
  readonly submissions: string[] = [];
  readonly actions: IUIButtonAction[] = [];
  private readonly states = new Map<object, Replacement>();
  private remaining = 16_384;

  /** 仅在块之间分叉，继承文档预算与按源码顺序收集的清单，不保留块内 AST 绑定。 */
  fork(): IuiEmitter {
    const next = new IuiEmitter();
    next.remaining = this.remaining;
    for (const image of this.images) next.images.add(image);
    next.submissions.push(...this.submissions);
    next.actions.push(...this.actions);
    return next;
  }

  /** 仅允许直接声明在顶层 const 解构中的 useState，状态键来自第一个绑定名。 */
  script(source: string, options: ParserOptions): string {
    const { program } = parse(source, options);
    if (program.interpreter) throw new SyntaxError("IUI does not support hashbangs");
    for (const statement of program.body) {
      if (statement.type !== "VariableDeclaration" || statement.kind !== "const") continue;
      for (const { id, init } of statement.declarations) {
        if (init?.type !== "CallExpression" || init.callee.type !== "Identifier" || init.callee.name !== "useState") continue;
        const [initial] = init.arguments;
        if (id.type !== "ArrayPattern" || id.elements.length !== 2 ||
            id.elements[0]?.type !== "Identifier" || id.elements[1]?.type !== "Identifier" ||
            init.arguments.length !== 1 || initial.type === "SpreadElement") {
          throw new SyntaxError("Expected const [value, setter] = useState(initial)");
        }
        // 保留初始值表达式本身，让常规遍历处理其中的嵌套语法。
        this.states.set(init.callee, {
          start: init.start!, end: initial.start!,
          code: `iui_state(${JSON.stringify(id.elements[0].name)},`,
        });
      }
    }
    const result = this.javascript(source, program, 0);
    this.states.clear();
    return result;
  }

  /** 只转换注册组件；属性表达式中的动态值由运行时按组件协议校验。 */
  element(source: string, node: JsxElement, depth: number, parent?: string, in_action = false): string {
    this.consume(depth);
    // A rejected subtree must not leave executable declarations in the host manifest.
    const actions = this.actions.length, submissions = this.submissions.length, images = this.images.size;
    try {
      return this.emit_element(source, node, depth, parent, in_action);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      this.actions.length = actions;
      this.submissions.length = submissions;
      for (const image of [...this.images].slice(images)) this.images.delete(image);
      return 'iui_node("Invalid",{})';
    }
  }

  private emit_element(source: string, node: JsxElement, depth: number, parent?: string, in_action = false): string {
    const opening = node.openingElement;
    if (opening.name.type !== "JSXIdentifier") throw new SyntaxError("Expected a simple IUI component name");
    // Unknown presentation wrappers may retain children, never arbitrary attributes or handlers.
    const name_hint = opening.name.name;
    const wrapper = !Object.hasOwn(catalog, name_hint) && /^[A-Z]/.test(name_hint) && node.children.length > 0;
    const tag = wrapper ? "Stack" : name_hint;
    const spec = definition(tag);
    if (parent) check_child(parent, tag);
    if (in_action && tag === "SvgAction") throw new SyntaxError("SvgAction cannot be nested");
    const allowed = { ...spec.required, ...spec.optional };
    const props = new Map<string, string>();
    let accordion_initial: string | undefined;
    let empty_handler = false;
    for (const attr of opening.attributes) {
      if (attr.type !== "JSXAttribute" || attr.name.type !== "JSXIdentifier") {
        throw new SyntaxError("IUI requires named attributes");
      }
      const name = attr.name.name;
      if (name !== "key" && (wrapper || !Object.hasOwn(allowed, name))) {
        if (/^(on|action|submit|src|href|ref|dangerously)/i.test(name)) throw new SyntaxError(`Unsupported interaction: ${name}`);
        continue; // Never emit or evaluate discarded attributes.
      }
      if (props.has(name)) throw new SyntaxError(`Duplicate ${tag} attribute: ${name}`);
      const value = attr.value?.type === "JSXExpressionContainer" ? attr.value.expression : attr.value;
      if (tag === "Button" && (name === "action" || name === "submit")) {
        const child = node.children[0];
        if (node.children.length !== 1 || child?.type !== "JSXText") throw new SyntaxError(`Button ${name} requires static text`);
        const label = jsx_text(child.value);
        if (!label.trim() || label.length > 512) throw new SyntaxError("Invalid button label");
        if (name === "action") {
          if (this.actions.length >= 32) throw new RangeError("Too many button actions");
          if (value?.type !== "ObjectExpression") throw new SyntaxError("Invalid action button");
          const action = button_action(value);
          this.actions.push({ label, ...action });
          props.set(name, JSON.stringify(action));
          continue;
        }
        // 提交意图固定，数据表达式随本地状态求值。
        this.submissions.push(label);
      }
      if (tag === "Image" && name === "src") {
        if (value?.type !== "StringLiteral" || !is_image_source(value.value)) {
          throw new SyntaxError("Image requires a static HTTP(S) URL, absolute path or inline raster");
        }
        this.images.add(value.value);
        if (this.images.size > 16) throw new RangeError("Too many IUI image sources");
      }
      if (!value && (name === "checked" || name === "hideLabel")) {
        props.set(name, "true");
        continue;
      }
      if (!value || value.type === "JSXEmptyExpression") throw new SyntaxError(`Missing value for ${tag}.${name}`);
      if (tag === "Accordion" && name === "value" && value.type === "StringLiteral") accordion_initial = value.value;
      if (tag === "Accordion" && name === "onChange" && value.type === "ArrowFunctionExpression") {
        empty_handler = value.params.length === 0 && value.body.type === "BlockStatement"
          && value.body.body.length === 0 && value.body.directives.length === 0;
      }
      const kind = literal_type(value);
      if (kind && (name === "key" ? !["number", "string"].includes(kind) : kind !== allowed[name])) {
        if (tag === "Stack" && name !== "key") continue;
        throw new SyntaxError(`Invalid value for ${tag}.${name}`);
      }
      if (value.type === "StringLiteral") {
        if ((name === "label" || name === "alt") && !value.value.trim()) throw new SyntaxError(`Empty ${tag} label`);
        props.set(name, JSON.stringify(value.value));
      } else {
        props.set(name, `(${this.javascript(source, value, depth + 1)})`);
      }
    }
    if (tag === "Button") check_button(name => props.has(name));
    for (const name of Object.keys(spec.required)) {
      if (!props.has(name)) throw new SyntaxError(`Missing ${tag}.${name}`);
    }

    // 字面量初值配空回调没有状态来源。仅此形式交由运行时按节点路径维护展开状态。
    if (empty_handler && accordion_initial !== undefined) {
      props.set("defaultValue", JSON.stringify(accordion_initial));
      props.delete("value");
      props.delete("onChange");
    }

    const children: string[] = [];
    for (const child of node.children) {
      switch (child.type) {
        case "JSXText": {
          const text = jsx_text(child.value);
          if (text && !accepts_text(tag)) {
            if (text.trim()) throw new SyntaxError(`Unexpected text inside ${tag}`);
            break;
          }
          if (text) children.push(JSON.stringify(text));
          break;
        }
        case "JSXElement":
          if (spec.children !== "nodes") throw new SyntaxError(`${tag} cannot contain components`);
          children.push(this.element(source, child, depth + 1, tag, in_action || tag === "SvgAction"));
          break;
        case "JSXExpressionContainer":
          if (child.expression.type !== "JSXEmptyExpression") {
            children.push(`(${this.javascript(source, child.expression, depth + 1)})`);
          }
          break;
        default:
          throw new SyntaxError("Unsupported IUI child");
      }
    }
    if (children.length && spec.children === "none") throw new SyntaxError(`${tag} cannot have children`);
    if (!children.length && (item_limit(tag) || tag === "SvgAction")) throw new SyntaxError(`Empty ${tag}`);
    const fields = Array.from(props, ([name, code]) => `${name}:${code}`);
    return `iui_node(${[JSON.stringify(tag), `{${fields.join(",")}}`, ...children].join(",")})`;
  }

  private consume(depth: number): void {
    if (depth > 80 || --this.remaining < 0) throw new RangeError("IUI syntax is too complex");
  }

  /** 每次只收集互不重叠的最外层替换，嵌套 JSX 由 element 递归展开。 */
  private javascript(source: string, root: Span, depth: number): string {
    const edits: Replacement[] = [];
    const visit = (node: unknown, level: number): void => {
      if (!node || typeof node !== "object" || !("type" in node)) return;
      this.consume(level);
      if (node.type === "JSXElement") {
        const jsx = node as JsxElement;
        edits.push({ start: jsx.start!, end: jsx.end!, code: `(${this.element(source, jsx, level + 1)})` });
        return;
      }
      if (node.type === "JSXFragment" || node.type === "ImportExpression" || node.type === "AwaitExpression" ||
          ("async" in node && node.async) || ("await" in node && node.await)) {
        throw new SyntaxError(`Unsupported IUI syntax: ${node.type}`);
      }
      if (node.type === "Identifier" && "name" in node) {
        const state = this.states.get(node);
        if (state) edits.push(state);
        else if (node.name === "useState" || node.name === "iui_state" || node.name === "iui_node") {
          throw new SyntaxError(`Invalid use of IUI binding: ${node.name}`);
        }
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
          for (const child of value) visit(child, level + 1);
        } else visit(value, level + 1);
      }
    };
    visit(root, depth);
    let cursor = root.start!;
    const parts: string[] = [];
    for (const edit of edits.sort((left, right) => left.start - right.start)) {
      parts.push(source.slice(cursor, edit.start), edit.code);
      cursor = edit.end;
    }
    parts.push(source.slice(cursor, root.end!));
    return parts.join("");
  }
}

/** 去掉 JSX 排版缩进，保留同一行内文字和插值之间的空格。 */
function jsx_text(value: string): string {
  const lines = value.replace(/\t/g, " ").split("\n");
  return lines.map((line, index) => {
    if (index > 0) line = line.trimStart();
    if (index < lines.length - 1) line = line.trimEnd();
    return line;
  }).filter(Boolean).join(" ");
}

/** Sources must be enumerable without evaluating a guest. The host still authorizes each file. */
function is_image_source(source: string): boolean {
  if (source !== source.trim() || /[\x00-\x1f\x7f\\]/.test(source)) return false;
  if (/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(source)) return true;
  if (source.length > 8192) return false;
  if (source.startsWith('/')) return !source.startsWith('//') && source.length > 1 && !source.split('/').includes('..');
  if (!/^https?:\/\/[^/\s]/i.test(source)) return false;
  try {
    const url = new URL(source);
    return !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}
