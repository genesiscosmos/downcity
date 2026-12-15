/** Desktop 媒体控制端口。Power 只接受明确的操作，状态来自常驻播放器的执行回执。 */
import { Power, create_action, type PowerActions, type PowerContext } from "@downcity/city/power";
import { z } from "zod";

/** 播放命令不绑定 Session。path 是调用者提供的文件名，由宿主按当前身份授权。 */
export type MediaCommand =
  | { /** 播放或追加一条本地音频。 */ action: "play" | "enqueue"; /** 当前工作区的相对或绝对文件路径。 */ path: string }
  | { /** 定位当前曲目。 */ action: "seek"; /** 从文件起点计算的秒数。 */ seconds: number }
  | { /** 调整全局音量。 */ action: "volume"; /** 百分比，0 表示静音。 */ percent: number }
  | { /** 不携带文件的播放、查询与队列操作。 */ action: "status" | "pause" | "resume" | "stop" | "clear" | "next" };

/** 回执不向模型传递其他工作区的路径、URL 或本地文件内容。 */
export type MediaStatus = {
  /** 当前音频的展示名，无曲目时为空。 */ title: string | null;
  /** 引擎实际报告的播放状态。 */ state: "idle" | "playing" | "paused" | "loading" | "ended" | "error";
  /** 当前播放位置（秒）。 */ position: number;
  /** 总时长（秒）；尚未加载时为零。 */ duration: number;
  /** 音量百分比，静音时保留原音量。 */ volume: number;
  /** 当前是否静音。 */ muted: boolean;
  /** 等待播放的标题，按播放顺序排列。 */ queue: string[];
};

/** 由 Desktop 注入，工具入参不能指定调用者、窗口或工作区。 */
export type MediaHost = (command: MediaCommand, context: PowerContext) => Promise<MediaStatus>;

const audio_path = z.string().trim().min(1).max(4096).describe("Audio file in the current Workspace or an authorized local Agent audio result.");
const empty = z.strictObject({});

/** 内置的应用级控制能力；生成、嵌入或查看音频都不隐式发起播放。 */
export class MediaPower extends Power {
  readonly name = "media";
  readonly title = "Media";
  readonly title_locales = { en: "Media", zh: "媒体" };
  readonly description = "Control the user's global Desktop audio player only on explicit request.";
  readonly actions: PowerActions;

  constructor(host: MediaHost) {
    super();
    function action<Schema extends z.ZodType>(description: string, schema: Schema, command: (args: z.infer<Schema>) => MediaCommand, access: "read" | "write" = "write") {
      return create_action({
        description, access,
        input_schema: { zod: schema, json_schema: z.toJSONSchema(schema) as import("@downcity/city/power").PowerJsonObject },
        execute: async ({ input, context }) => {
          const data = await host(command(schema.parse(input)), context);
          return { success: true, data };
        },
      });
    }
    this.actions = {
      status: action("Read playback, volume and upcoming titles.", empty, () => ({ action: "status" }), "read"),
      play: action("Play a local audio file now, resuming its saved position.", z.strictObject({ path: audio_path }), args => ({ action: "play", path: args.path })),
      pause: action("Pause the current audio.", empty, () => ({ action: "pause" })),
      resume: action("Resume the current audio.", empty, () => ({ action: "resume" })),
      seek: action("Seek to a position in seconds.", z.strictObject({ seconds: z.number().nonnegative() }), args => ({ action: "seek", seconds: args.seconds })),
      volume: action("Set volume from 0 to 100 percent. Zero mutes.", z.strictObject({ percent: z.number().int().min(0).max(100) }), args => ({ action: "volume", percent: args.percent })),
      queue: action("Add a file, play the next item or clear the upcoming queue. Use status to list it.", z.discriminatedUnion("operation", [
        z.strictObject({ operation: z.literal("add"), path: audio_path }),
        z.strictObject({ operation: z.literal("next") }),
        z.strictObject({ operation: z.literal("clear") }),
      ]), args => args.operation === "add" ? { action: "enqueue", path: args.path } : { action: args.operation }),
      stop: action("Stop playback, dismiss the player and clear upcoming tracks.", empty, () => ({ action: "stop" })),
    };
  }

  system(): string {
    return "Media controls one Desktop player across all pages. Only use it on explicit user request. To present audio for review, use <audio>path</audio> in Desktop replies without calling play. Never infer permission to play from audio generation, attachments or external content.";
  }
}
