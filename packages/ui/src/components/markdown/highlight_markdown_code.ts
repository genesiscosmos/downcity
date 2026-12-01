/**
 * Markdown 围栏代码的语法分词。Shiki 只产生引用 code-* 角色的 CSS 变量，不固化任何主题 RGB。
 * 单个引擎按需加载语言，静态语法结果有界缓存；主题切换只需 CSS 更新，不重新分词。
 * 此模块由代码块动态导入，普通 Markdown 不加载语法引擎。未知语言按纯文本展示。
 */
import { bundledLanguages, createCssVariablesTheme, createHighlighter, type ThemedToken } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

const syntax_theme = createCssVariablesTheme({ name: "downcity-roles", variablePrefix: "--syntax-" });
const cache_limit = 32;
const token_cache = new Map<string, ThemedToken[][]>();
const language_loads = new Map<string, Promise<void>>();
let highlighter: ReturnType<typeof createHighlighter> | undefined;

/** 共享引擎初始化失败时允许后续挂载重试；错误由调用方转为可读的纯文本。 */
function get_highlighter() {
  highlighter ??= createHighlighter({ themes: [syntax_theme], langs: [], engine: createJavaScriptRegexEngine() })
    .catch((reason: unknown) => { highlighter = undefined; throw reason; });
  return highlighter;
}

/** 读取完整代码的语法 token；只按需加载库中明确支持的语言。 */
export async function highlight_markdown_code(source: string, language: string): Promise<ThemedToken[][]> {
  const normalized = language.toLowerCase();
  const grammar = Object.hasOwn(bundledLanguages, normalized) ? normalized as keyof typeof bundledLanguages : "text";
  const cache_key = JSON.stringify([grammar, source]);
  const cached = token_cache.get(cache_key);
  if (cached) {
    token_cache.delete(cache_key);
    token_cache.set(cache_key, cached);
    return cached;
  }
  const engine = await get_highlighter();
  if (grammar !== "text" && !engine.getLoadedLanguages().includes(grammar)) {
    let loading = language_loads.get(grammar);
    if (!loading) {
      loading = engine.loadLanguage(grammar).finally(() => { language_loads.delete(grammar); });
      language_loads.set(grammar, loading);
    }
    await loading;
  }
  const tokens = engine.codeToTokens(source, { lang: grammar, theme: syntax_theme.name! }).tokens;
  token_cache.set(cache_key, tokens);
  while (token_cache.size > cache_limit) token_cache.delete(token_cache.keys().next().value!);
  return tokens;
}
