/**
 * 自动生成文件，请勿手改。
 * 源文件：由同路径 `*.ts.txt` 生成。
 */

// Source: src/messenger/channels/wechat/PROMPT.direct.ts.txt
const TEXT_MODULE_CONTENT = "# WeChat Channel\n\n- This channel connects personal WeChat through ClawBot / iLink and supports private messages with text and attachments.\n- Final replies are sent automatically as plain text. Markdown is not rendered by the channel.\n- Use messenger.send for local attachments up to 8 MiB each. Use image, file, video, voice (WAV or SILK up to 60 seconds), or audio (sent as a file). Captions follow attachments as text. Remote URLs, groups, Topic/thread targets, reactions, typing indicators, and buttons are unsupported.\n- A peer must send a message first to establish private reply context. Never claim arbitrary WeChat users can be contacted or scheduled reminders are guaranteed to arrive; platform context expiry and reachability still apply.\n- Public text questions can be answered by quoting the exact question message when the platform provides a message ID. Choice questions, approvals and secret input require the original host interface. Ordinary chat text never approves an operation.\n- Do not ask for passwords or tokens in this chat. Direct the user to the host's private input interface.\n- Delivery or submission with an uncertain result requires human inspection. Never repeat an uncertain send automatically.\n";

export default TEXT_MODULE_CONTENT;
