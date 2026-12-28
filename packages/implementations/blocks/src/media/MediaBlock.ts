/** 独立 City 的媒体 Action。调用身份由 City 提供，设备回执只保留公开状态。 */
import type { BlockAction, BlockActions, BlockContext, BlockDefinition, BlockJsonValue } from "@downcity/city/block";
import type { DesktopEvent } from "@downcity/city/local";
import { z } from "zod";

type MediaCommand = Extract<DesktopEvent, { event: "media" }>["command"];
export type MediaChannel = (command: MediaCommand, context: BlockContext) => Promise<unknown>;

const media_status = z.strictObject({
  title: z.string().nullable(), state: z.enum(["idle", "playing", "paused", "loading", "ended", "error"]),
  position: z.number().nonnegative(), duration: z.number().nonnegative(),
  volume: z.number().int().min(0).max(100), muted: z.boolean(), queue: z.array(z.string()).max(50),
});

const audio_path = z.string().trim().min(1).max(4096).describe("Audio file in the current Workspace or an authorized local Agent audio result.");
const empty = z.strictObject({});

/** City 注册的应用级控制能力；生成、嵌入或查看音频都不隐式发起播放。 */
export class MediaBlock implements BlockDefinition {
  readonly name = "media";
  readonly title = "Media";
  readonly title_locales = { en: "Media", zh: "媒体" };
  readonly description = "Control the user's global Desktop audio player only on explicit request.";
  readonly actions: BlockActions;

  constructor(run: MediaChannel) {
    /** City 负责校验与参数转换；这里只把已解析的参数映射为播放器命令。 */
    function action<Input extends BlockJsonValue>(
      description: string,
      schema: z.ZodType<Input>,
      command: (args: Input) => MediaCommand,
      access: "read" | "write" = "write",
    ): BlockActions[string] {
      const execute: BlockAction<Input>["execute"] = async ({ input, context }) => ({
        success: true,
        data: media_status.parse(await run(command(input), context)),
      });
      return { description, access, input_schema: { zod: schema }, execute };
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
