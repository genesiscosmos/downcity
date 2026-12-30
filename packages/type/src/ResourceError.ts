/** 可跨本机管理通道传输的业务失败。 */
export class ResourceError extends Error {
  constructor(
    /** 稳定的机器错误码，不依赖异常文案。 */
    readonly code: string,
    message: string,
    /** CLI 退出码；SDK 调用方可以只使用 code。 */
    readonly exit_code: number,
    /** 重试前不需要修改输入的暂时性错误。 */
    readonly retryable = false,
    /** 已提交事实或目标地址，不得包含凭据或私密回答。 */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ResourceError";
  }
}
