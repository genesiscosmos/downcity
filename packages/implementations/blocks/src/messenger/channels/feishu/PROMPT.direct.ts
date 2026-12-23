/**
 * 自动生成文件，请勿手改。
 * 源文件：由同路径 `*.ts.txt` 生成。
 */

// Source: src/messenger/channels/feishu/PROMPT.direct.ts.txt
const TEXT_MODULE_CONTENT = "# Feishu Channel\n\n## Usage Constraints\n\n- Final output is automatically sent as text to the current Feishu conversation. Send attachments through Messenger's ordered content blocks.\n- Attachments require controlled local Workspace files; HTTP(S) attachment URLs are not supported.\n- Image blocks upload as images. File, voice, audio, and video blocks upload as files; captions are sent as following text.\n- `thread_id` is not supported. The Bot needs permission to send to the target chat. Reactions through Messenger are Telegram-only.\n";

export default TEXT_MODULE_CONTENT;
