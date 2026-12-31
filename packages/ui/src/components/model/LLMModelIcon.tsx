/** 展示模型品牌图标，优先识别模型族，再使用提供商品牌兜底。 */

import { SiBytedance, SiDeepseek, SiGooglegemini, SiMinimax, SiQwen } from "react-icons/si";
import { TbBrandOpenai, TbSparkles } from "react-icons/tb";

import type { LLMModelIconProps } from "../../types/model-controls";

/** 模型族要求分隔符边界，名称后允许直接接数字版本（如 qwen3、glm5）。 */
const model_family_rules = [
  ["typesafe", /(?:^|[^a-z0-9])jev(?=$|[^a-z0-9]|\d)/i],
  ["openai", /(?:^|[^a-z0-9])(?:(?:gpt|chatgpt)(?=$|[^a-z0-9]|\d)|o[134](?=$|[^a-z0-9]))/i],
  ["claude", /(?:^|[^a-z0-9])claude(?=$|[^a-z0-9]|\d)/i],
  ["gemini", /(?:^|[^a-z0-9])(?:gemini|nano[\s_-]+banana)(?=$|[^a-z0-9]|\d)/i],
  ["deepseek", /(?:^|[^a-z0-9])deepseek(?=$|[^a-z0-9]|\d)/i],
  ["qwen", /(?:^|[^a-z0-9])(?:qwen|qwq)(?=$|[^a-z0-9]|\d)/i],
  ["grok", /(?:^|[^a-z0-9])grok(?=$|[^a-z0-9]|\d)/i],
  ["zai", /(?:^|[^a-z0-9])(?:glm|z[\s_-]+image)(?=$|[^a-z0-9]|\d)/i],
  ["kimi", /(?:^|[^a-z0-9])kimi(?=$|[^a-z0-9]|\d)/i],
  ["minimax", /(?:^|[^a-z0-9])(?:minimax|abab|hailuo)(?=$|[^a-z0-9]|\d)/i],
  ["bytedance", /(?:^|[^a-z0-9])(?:doubao|seedream|seedance)(?=$|[^a-z0-9]|\d)/i],
] as const;

/** 提供商品牌只在没有模型族线索时使用，避免兼容通道覆盖模型归属。 */
const provider_brand_rules = [
  ["typesafe", /(?:^|[^a-z0-9])typesafe(?=$|[^a-z0-9])/i],
  ["claude", /(?:^|[^a-z0-9])anthropic(?=$|[^a-z0-9])/i],
  ["kimi", /(?:^|[^a-z0-9])moonshot(?=$|[^a-z0-9])/i],
  ["zai", /(?:^|[^a-z0-9])(?:zhipu|zai|z\.ai)(?=$|[^a-z0-9])/i],
  ["grok", /(?:^|[^a-z0-9])(?:xai|x\.ai)(?=$|[^a-z0-9])/i],
  ["bytedance", /(?:^|[^a-z0-9])(?:bytedance|volcengine)(?=$|[^a-z0-9])/i],
  ["openai", /(?:^|[^a-z0-9])openai(?=$|[^a-z0-9])/i],
  ["gemini", /(?:^|[^a-z0-9])google(?=$|[^a-z0-9])/i],
] as const;

/** 路径末段、显示名、完整 ID 依次识别模型族，标签补充自定义模型 ID。 */
export function resolve_model_brand(model_id: string, model_name?: string, tags: readonly string[] = []) {
  const id = String(model_id || "");
  const model_id_tail = id.split(/[/:]/).filter(Boolean).at(-1) || id;
  const identity_values = [model_id_tail, String(model_name || ""), id];
  const values = [...identity_values, ...tags.map((tag) => String(tag))];

  for (const value of values) {
    const match = model_family_rules.find(([, pattern]) => pattern.test(value));
    if (match) return match[0];
  }
  for (const value of values) {
    const match = provider_brand_rules.find(([, pattern]) => pattern.test(value));
    if (match) return match[0];
  }
  return undefined;
}

/** 从模型身份和目录元数据识别品牌，未知模型保留通用图标。 */
export function LLMModelIcon({ model_id, model_name, tags = [], size_class = "size-(--ui-icon-size-20)" }: LLMModelIconProps) {
  const brand = resolve_model_brand(model_id, model_name, tags);
  const icon_class = `${size_class} shrink-0`;
  if (brand === "openai") return <TbBrandOpenai className={icon_class} aria-label="OpenAI" />;
  if (brand === "typesafe") return <TypeSafeIcon class_name={icon_class} />;
  if (brand === "claude") return <ClaudeIcon class_name={size_class} />;
  if (brand === "gemini") return <SiGooglegemini className={`${icon_class} dc-chat-model-gemini`} aria-label="Gemini" />;
  if (brand === "deepseek") return <SiDeepseek className={`${icon_class} dc-chat-model-deepseek`} aria-label="DeepSeek" />;
  if (brand === "qwen") return <SiQwen className={`${icon_class} dc-chat-model-qwen`} aria-label="Qwen" />;
  if (brand === "grok") return <GrokIcon class_name={size_class} />;
  if (brand === "zai") return <ZaiIcon class_name={size_class} />;
  if (brand === "kimi") return <KimiIcon class_name={size_class} />;
  if (brand === "minimax") return <SiMinimax className={icon_class} aria-label="MiniMax" />;
  if (brand === "bytedance") return <SiBytedance className={icon_class} aria-label="ByteDance" />;
  return <span className={`${size_class} flex shrink-0 items-center justify-center dc-chat-muted-text`}><TbSparkles className="size-full" /></span>;
}

/** Jev 使用 TypeSafe 品牌图标，来源：https://models.dev/logos/typesafe.svg */
function TypeSafeIcon({ class_name }: { /** 图标尺寸与布局样式。 */ class_name: string }) {
  return (
    <svg viewBox="0 0 24 24" className={class_name} aria-label="TypeSafe" fill="currentColor">
      <path transform="translate(3.757 0)" d="M12.756 2.928V7.067L16.486 9.487 16.487 18.652 8.244 24 3.732 21.073V16.82L0 14.399V5.35L0.355 5.118 8.244 0Z M5.94 20.65L8.242 22.144 14.275 18.227 11.975 16.735Z M9.022 10.332V14.4L5.29 16.822V19.216L11.197 15.383V8.921Z M12.756 15.384L14.928 16.794V10.332L12.756 8.922Z M2.21 13.976L4.511 15.47 6.812 13.976 4.512 12.485Z M1.559 6.193V12.544L3.731 11.134V7.066L7.464 4.643V2.36L1.56 6.193Z M5.291 11.132L7.463 12.542V10.332L5.292 8.921V11.132Z M5.94 7.487L8.244 8.981 10.544 7.488 8.244 5.994Z M9.024 4.643L11.196 6.054V3.774L9.024 2.359Z" />
    </svg>
  );
}

/** Claude 品牌图标。 */
function ClaudeIcon({ class_name }: { /** 尺寸样式。 */ class_name: string }) { return <svg viewBox="0 0 24 24" className={`${class_name} shrink-0`} aria-label="Claude"><path fill="#D97757" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-8.664-.461L0 11.784l.535-.673 8.585.673h.389l.055-.157-7.571-5.405-.158-1.008.656-.722 6.61 4.927.268-.176L6.113.729 6.283.134 6.696 0l.996.134 4.296 8.767h.249l.675-7.147.376-.91.747-.492.584.28.48.685-1.166 7.14h.212l4.807-5.766h1.033l.76 1.129-5.94 7.18.073.11 6.791-1.405.833.388.091.395-.328.807-6.798 1.623.007.091 6.333.522.79.522.474.638-.079.485-1.215.62-6.994-1.648v.11l6.079 5.208.127.578-.322.455-.34-.049-6.13-4.772h-.128l3.415 5.25.122 1.08-.17.353-.608.213-.668-.122-4.072-6.035-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747 1.482-7.562-.152-.042-5.34 6.757-.414.164-.717-.37.067-.662 5.125-6.595-.061-.158-6.49 4.437-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312z" /></svg>; }

/** Grok 品牌图标。 */
function GrokIcon({ class_name }: { /** 尺寸样式。 */ class_name: string }) { return <svg viewBox="0 0 24 24" className={`${class_name} shrink-0`} aria-label="Grok"><path fill="currentColor" d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42.225-4.225 1.6-6.153 2.935-8.624l-14.733 14.792M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-2.153 5.912-4.022 7.947l7.62-6.815" /></svg>; }

/** Z.ai 品牌图标。 */
function ZaiIcon({ class_name }: { /** 尺寸样式。 */ class_name: string }) { return <svg viewBox="0 0 24 24" className={`${class_name} shrink-0`} aria-label="Z.ai"><path fill="currentColor" d="M12.105 2L9.927 4.953H.653L2.83 2h9.276zM23.254 19.048L21.078 22h-9.242l2.174-2.952h9.244zM24 2L9.264 22H0L14.736 2H24z" /></svg>; }

/** Kimi 品牌图标。 */
function KimiIcon({ class_name }: { /** 尺寸样式。 */ class_name: string }) { return <svg viewBox="0 0 24 24" className={`${class_name} shrink-0`} aria-label="Kimi"><path fill="#027AFF" d="M19.738 5.776c.163-.209.306-.4.457-.585-.725-1.111-.721-2.145-.344-3.115.283-.73.909-1.072 1.674-1.145 1.31-.124 2.178.451 2.389 1.732.281 1.676-.574 2.792-1.828 2.956-.718.096-1.446.108-2.348.157z" /><path fill="currentColor" d="M17.962 1.844h-4.326l-3.425 7.81H5.369V1.878H1.5V22h3.87v-8.477h6.824a3.025 3.025 0 002.743-1.75V22h3.87v-8.477a3.87 3.87 0 00-3.588-3.86v-.01h-2.125a3.94 3.94 0 002.323-2.12l2.545-5.689z" /></svg>; }
