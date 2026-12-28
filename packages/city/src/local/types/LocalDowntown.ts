/** 本机 Downtown 公开配置，凭据由 City 宿主持有。 */
export type CityLocalProtocol = "completions" | "responses" | "anthropic" | "gemini";

/** 仅标明导入来源，重新导入时重新发现目录，不保存文件路径或登录信息。 */
export interface CityImportOrigin {
  /** 对应添加弹窗中的三种导入动作。 */
  kind: "codex" | "claude" | "magpie";
  /** Codex 的配置选择；没有命名 Profile 时省略。 */
  profile?: string;
}

/** 用户主动打开导入窗口时请求一次预览。 */
export interface CityImportRequest {
  /** 要预览的来源，文件位置由主进程固定。 */
  kind: CityImportOrigin["kind"];
  /** Magpie 自定义网关，留空时发现本机网关。 */
  address?: string;
  /** 仅用于用户指定的 Magpie 网关，不进入响应。 */
  api_key?: string;
  /** 重新导入时标明原配置，用于匹配同一网关。 */
  downtown_id?: string;
}

/** 已登记的模型。 */
export interface CityLocalModel {
  /** 宿主分配的稳定模型引用，不由展示名称派生。 */
  id: string;
  /** 发送给上游的真实模型标识。 */
  upstream_model: string;
  /** 上游公布的上下文容量，未提供时使用 SDK 默认值。 */
  context_window?: number;
  /** 上游提供的默认输出上限，按 token 计。 */
  max_output_tokens?: number;
  /** 选择器内显示的模型名。 */
  name: string;
}

/** 当前 Downtown 内的一个上游渠道。 */
export interface CityLocalChannel {
  /** 仅导入渠道携带，用于从原来源更新模型列表。 */
  origin?: CityImportOrigin;
  /** 编辑时用于匹配凭据和现有模型的渠道标识。 */
  id: string;
  /** 由 SDK 实现的上游协议。 */
  protocol: CityLocalProtocol;
  /** 不包含认证信息的 API 根地址。 */
  base_url: string;
  /** 此渠道提供的模型及其稳定引用。 */
  models: CityLocalModel[];
}

/** 单个可导入渠道的公开预览，剔除配置中的所有私有字段。 */
export interface CityImportCandidate extends Pick<CityLocalChannel, "base_url" | "protocol"> {
  /** 与候选项匹配的来源及 Profile。 */
  origin: CityImportOrigin;
  /** 尚未分配本地 ID 的模型。 */
  models: Omit<CityLocalModel, "id">[];
}

/** 本地 Downtown，无需远程账户。 */
export interface CityLocalDowntown {
  /** 此配置在 city.town 中的唯一登记标识。 */
  downtown_id: string;
  /** 同时作为模型来源名称展示。 */
  name: string;
  /** 每次保存递增，用于拒绝过期编辑。 */
  revision: number;
  /** 停用只解除登记，不删除配置。 */
  enabled: boolean;
  /** 已启用但本次装配失败，可修改配置后重试。 */
  unavailable: boolean;
  /** 客户端只读公开配置，永不返回密钥。 */
  channels: CityLocalChannel[];
}

/** 一次完整的配置提交。省略 ID 表示新增。 */
export interface CityLocalDowntownInput {
  /** 已有来源的宿主 ID。 */
  downtown_id?: string;
  /** 编辑前读取的版本号。 */
  revision?: number;
  /** 来源名称。 */
  name: string;
  /** 保存后是否参与路由。 */
  enabled: boolean;
  /** 完整渠道列表，未提交的旧渠道视为移除。 */
  channels: Array<{
    /** 保存来源选择，手动渠道省略。 */
    origin?: CityImportOrigin;
    /** 已有渠道 ID，必须属于当前来源。 */
    id?: string;
    /** SDK 协议类型。 */
    protocol: CityLocalProtocol;
    /** 不含认证信息的 API 根地址。 */
    base_url: string;
    /** 仅写入。地址和协议均不变时，留空保留已有密钥。 */
    api_key?: string;
    /** 完整模型列表。 */
    models: Array<{
      /** 已有模型 ID，必须属于当前渠道。 */
      id?: string;
      /** 上游模型 ID，变更时需分配新引用。 */
      upstream_model: string;
      /** 导入时由上游提供的上下文容量。 */
      context_window?: number;
      /** 导入时由上游提供的输出上限。 */
      max_output_tokens?: number;
      /** 可选展示名，默认采用上游模型 ID。 */
      name?: string;
    }>;
  }>;
}
