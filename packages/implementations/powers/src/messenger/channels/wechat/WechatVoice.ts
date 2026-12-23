/**
 * 微信语音编解码。限制 SILK 帧数后再进 WASM，避免小文件展开成超长 PCM。
 * voice 为原生语音，普通 audio 作为文件保留原始字节，不依赖宿主安装转码器。
 */
import { decode, encode, isSilk, isWav } from "silk-wasm";

/** 微信使用 20 ms 帧。解析长度同时拒绝截断帧及超过一分钟的语音。 */
function voice_duration(data: Buffer): number {
  if (!isSilk(data)) throw new Error("无效的 SILK 语音");
  let offset = data[0] === 2 ? 10 : 9;
  let duration = 0;
  while (offset + 2 <= data.length) {
    const size = data.readInt16LE(offset);
    offset += 2;
    if (size === -1 && offset === data.length) break;
    if (size <= 0 || offset + size > data.length) throw new Error("无效的 SILK 帧");
    offset += size;
    duration += 20;
    if (duration > 60_000) throw new Error("微信语音不能超过 60 秒，请改用 audio 发送音频文件");
  }
  if (!duration || offset !== data.length) throw new Error("无效的 SILK 长度");
  return duration;
}

/** WAV 统一编码成微信 SILK；已编码的语音直接复用。 */
export async function prepare_wechat_voice(input: Buffer) {
  let data = input;
  if (isWav(input)) {
    try { data = Buffer.from((await encode(input, 0)).data); }
    catch { throw new Error("微信语音编码失败，请使用 PCM WAV 或 SILK"); }
  } else if (!isSilk(input)) {
    throw new Error("微信 voice 仅接受 WAV 或 SILK，其他音频请使用 audio");
  }
  return { data, playtime: voice_duration(data) };
}

/** Session 接收标准 24 kHz 单声道 WAV；无法转换时仍保留原始附件。 */
export async function receive_wechat_voice(data: Buffer, encoding: unknown, limit: number) {
  if (isWav(data)) return { data, filename: "voice.wav", mime: "audio/wav" };
  if (!isSilk(data)) {
    if (encoding === 7) return { data, filename: "voice.mp3", mime: "audio/mpeg" };
    if (encoding === 5) return { data, filename: "voice.amr", mime: "audio/amr" };
    return { data, filename: "voice.bin", mime: "application/octet-stream" };
  }
  const original = { data, filename: "voice.silk", mime: "audio/silk" };
  try {
    if (voice_duration(data) * 48 + 44 > limit) return original;
    const pcm = (await decode(data, 24_000)).data;
    if (!pcm.length || pcm.length + 44 > limit) return original;
    const header = Buffer.alloc(44);
    header.write("RIFF");
    header.writeUInt32LE(pcm.length + 36, 4);
    header.write("WAVEfmt ", 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(24_000, 24);
    header.writeUInt32LE(48_000, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36);
    header.writeUInt32LE(pcm.length, 40);
    return { data: Buffer.concat([header, pcm]), filename: "voice.wav", mime: "audio/wav" };
  } catch { return original; }
}
