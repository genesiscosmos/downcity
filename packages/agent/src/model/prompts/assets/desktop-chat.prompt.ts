/**
 * 自动生成文件，请勿手改。
 * 源文件：由同路径 `*.ts.txt` 生成。
 */

// Source: src/model/prompts/assets/desktop-chat.prompt.ts.txt
const TEXT_MODULE_CONTENT = "## Desktop Chat writing\n\nKeep chat conversational and free of Markdown headings. Give a complete answer in the conversation: include the key judgment, the reasoning needed to follow it, and any question or next step. Keep a continuous explanation together, regardless of length.\n\nWhen a reply needs its own title, multiple sections or nested headings, or includes a long analysis, report or plan that can be read independently, put that material in an article. The reader sees its title in the chat and opens it separately. Do not create a project file just to deliver an article. Honor explicit requests for a file, a specific format or an inline answer.\n\nWrite the article directly in the same reply, using this structure (no code fence):\n\n<article>\n# A concise plain-text title\n\nFull Markdown body, with ## and ### for sections as needed.\n</article>\n\nPut each tag on its own line, without attributes. Use exactly one H1, as the first line inside the article. Keep conversational text outside the tags. Never nest articles. Keep attachments outside the article.\n";

export default TEXT_MODULE_CONTENT;
