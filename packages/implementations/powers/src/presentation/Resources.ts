/**
 * Presentation 图片来源的纯求值投影。
 * 使用与浏览器相同的 lang-core evaluator 求初始/当前状态；只解释图片消费组件的字段，
 * 不把用户数据中的任意 src 当成资源，也不访问文件或网络。未来交互状态由浏览器反馈覆盖。
 */
import { evaluateRoot, type Library, type EvaluationContext } from "@openuidev/lang-core";
import { parse_presentation_content } from "./OpenUICatalog.js";
import { COMPOUND_VALUES, YEAR_LABELS } from "./Functions.js";
import { PRESENTATION_LIST_FUNCTIONS } from "./ListFunctions.js";
import { collect_markdown_images } from "./MarkdownResources.js";
import catalog from "./openui-catalog.json" with { type: "json" };

// 服务端只需字段名和函数契约；不载入 React 或组件实现。无远程引用可被解析。
const evaluation_library = { components: Object.fromEntries(Object.keys(catalog.schema.properties).map((name) => [name, { props: { shape: {} } }])) } as unknown as Library;
const definitions = [COMPOUND_VALUES, YEAR_LABELS, ...PRESENTATION_LIST_FUNCTIONS];
const functions = Object.fromEntries(definitions.map((definition) => [definition.name, {
  ...catalog.schema.functions[definition.name as keyof typeof catalog.schema.functions], fn: definition.fn,
}])) as EvaluationContext["functions"];
const image_components = new Set(["Image", "ImageBlock", "ImageText", "ImageTextLarge"]);
const background_components = new Set(["VisualCardItem", "ContextCardItem"]);
const markdown_fields: Record<string, string[]> = {
  MarkDownRenderer: ["textMarkdown"], TextContent: ["text"], Callout: ["description"],
  StepsItem: ["details"], ContextCardItem: ["body"], TextCallout: ["description"],
};

/** 有界、去重的图片源；可选 values 仅用于验证同一界面的实际交互状态。 */
export function collect_presentation_resources(content: string, values: Record<string, unknown> = {}, backgrounds_only = false): string[] {
  const parsed = parse_presentation_content(content);
  const state = { ...parsed.stateDeclarations, ...values };
  const errors: import("@openuidev/lang-core").OpenUIError[] = [];
  const root = evaluateRoot(parsed, { library: evaluation_library, store: null, errors,
    ctx: { getState: (name) => state[name], resolveRef: () => null, functions } });
  if (errors.length) throw new Error(`Cannot evaluate Presentation resources: ${errors[0]!.message}`);
  const sources = new Set<string>();
  let budget = 30000;
  function add(value: unknown) {
    if (typeof value !== "string" || !value.trim()) return;
    const source = value.trim();
    if (source.length > 8192 || sources.size >= 32 && !sources.has(source)) throw new Error("Presentation images exceed 32 sources or URL length limit");
    sources.add(source);
  }
  function visit(value: unknown, depth = 0): void {
    if (--budget < 0 || depth > 64) throw new Error("Presentation resource tree exceeds budget");
    if (Array.isArray(value)) { for (const child of value) visit(child, depth + 1); return; }
    if (!value || typeof value !== "object") return;
    const node = value as { type?: string; typeName?: string; props?: Record<string, unknown> };
    if (node.type !== "element" || !node.typeName || !node.props) return;
    const props = node.props;
    if (!backgrounds_only && image_components.has(node.typeName)) add(props.src);
    if (background_components.has(node.typeName)) add(props.bgImageSrc);
    if (!backgrounds_only && node.typeName === "ImageGallery" && Array.isArray(props.images)) for (const image of props.images) add(image?.src);
    if (!backgrounds_only && node.typeName === "ListItem" && props.image && typeof props.image === "object") add((props.image as Record<string, unknown>).src);
    for (const field of backgrounds_only ? [] : markdown_fields[node.typeName] ?? []) if (typeof props[field] === "string") for (const source of collect_markdown_images(props[field])) add(source);
    // 仅在组件属性中寻找真正子组件；普通 JSON 不递归解释图片字段。
    function children(child: unknown): void {
      if (Array.isArray(child)) { for (const item of child) children(item); }
      else if (child && typeof child === "object" && (child as { type?: string }).type === "element") visit(child, depth + 1);
    }
    for (const [key, child] of Object.entries(props)) if (!["action", "params"].includes(key)) children(child);
  }
  visit(root);
  return [...sources];
}

/** 非本地地址不会触发发布前 HTTP 请求；其它协议立即拒绝。 */
export function local_presentation_path(source: string): string | null {
  const value = source.trim();
  if (/^https?:\/\//i.test(value) || /^data:image\/(png|jpeg|gif|webp|avif);base64,/i.test(value)) return null;
  if (!value || value.startsWith("//") || value.includes("\0")) throw new Error("Unsupported Presentation image source");
  if (/^file:/i.test(value)) {
    const url = new URL(value);
    if (url.hostname && url.hostname !== "localhost" || url.search || url.hash) throw new Error("Unsupported local image URL");
    const file_path = decodeURIComponent(url.pathname);
    if (!file_path.startsWith("/") || file_path.startsWith("//") || file_path.includes("\0")) throw new Error("Local images require an absolute Workspace path");
    return file_path;
  }
  if (/^downcity-file:/i.test(value)) throw new Error("Use the original Workspace path, not a Desktop file URL");
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) throw new Error("Unsupported Presentation image protocol");
  // 读文件成功不代表 Desktop 能解析相对地址；发布与显示必须使用同一个绝对来源。
  if (!value.startsWith("/")) throw new Error("Resolve local image sources to absolute Workspace paths before calling show");
  return value;
}

/** 反馈不携带 query、fragment、data 内容或响应正文；资源身份另外使用散列。 */
export function describe_presentation_resource(source: string): string {
  if (/^https?:/i.test(source)) { const url = new URL(source); return `${url.origin}${url.pathname}`.slice(0, 1024); }
  if (/^data:/i.test(source)) return "inline image";
  return source.split(/[?#]/, 1)[0]!.slice(0, 1024);
}
