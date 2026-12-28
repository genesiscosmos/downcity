/** 持久化的远程服务配置。 */
export interface CityRemoteConfig {
  /** 是否在 City 生命周期中开放 HTTP。 */ enabled: boolean;
  /** 监听主机，默认仅本机。 */ host: string;
  /** HTTP 监听端口。 */ port: number;
}
/** 当前真实服务状态。 */
export interface CityRemoteState {
  /** 已保存的监听设置，与远程访问地址独立。 */ config: CityRemoteConfig;
  /** 用户自行配置的远程 HTTPS 根地址；空值表示新码默认采用实际本机监听地址。 */ remote_url: string | null;
  /** 实际运行状态。 */ status: "disabled" | "running" | "error";
  /** 已监听地址，未运行时为空。 */ url: string | null;
  /** 启动失败原因。 */ error: string | null;
}
