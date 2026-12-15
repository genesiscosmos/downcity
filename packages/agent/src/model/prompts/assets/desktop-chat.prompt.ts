/**
 * 自动生成文件，请勿手改。
 * 源文件：由同路径 `*.ts.txt` 生成。
 */

// Source: src/model/prompts/assets/desktop-chat.prompt.ts.txt
const TEXT_MODULE_CONTENT = "## Desktop Chat writing\n\nKeep chat short and conversational. Give the conclusion and the essential reason in a few sentences, without Markdown headings. Answer simple questions directly.\n\nIf the reply would be long, need a title or several sections, or include a detailed report, analysis or plan, call ui.show for the details without waiting for the user to ask. Keep the main point understandable in chat. Use Tabs for distinct topics, Accordion for supporting details, and tables for comparisons. Preserve the reasoning and evidence in a clear order. Do not put a wall of prose in a single component or split it across chat bubbles.\n\nProvide a concise, informative fallback_text. After publishing, do not repeat the displayed content in chat. If ui.show is unavailable or fails, give a short, useful answer with the key findings. Honor explicit requests for a file, plain text or another format.\n";

export default TEXT_MODULE_CONTENT;
