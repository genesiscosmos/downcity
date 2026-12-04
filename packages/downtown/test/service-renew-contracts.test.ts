/** Service.renew 公共强类型契约；不执行示例或访问上游。 */
import { AIService, EnvService, InstallableService, Service, type Context, type ServiceInstallContext, type AIServiceRenew, type RelayCatalog } from "@downcity/downtown";

type SearchConfig = {
  /** 新操作允许返回的最大条目数。 */
  max_items: number;
};
class SearchService extends Service<SearchConfig> {
  private config: SearchConfig = Object.freeze({ max_items: 20 });
  constructor() {
    super({ id: "search" });
    this.action("query", async (ctx) => ({ max_items: this.operation_config(ctx, this.config).max_items }));
  }
  protected override on_bind_operation(ctx: Context): void { this.operation_config(ctx, this.config); }
  protected override on_renew(next: SearchConfig): () => void {
    if (!next || Object.keys(next).some((key) => key !== "max_items") || !Number.isSafeInteger(next.max_items) || next.max_items <= 0) throw new TypeError("Invalid max_items");
    const config = Object.freeze({ max_items: next.max_items });
    return () => { this.config = config; };
  }
}
class Installed extends InstallableService<SearchConfig> {
  install(_ctx: ServiceInstallContext): void {}
  protected override on_renew(next: SearchConfig): () => void { return () => { void next; }; }
}

function check(ai: AIService, catalog: RelayCatalog): void {
  void ai.renew({ models: [] });
  void ai.renew({ models: [], catalog, expected_revision: 1 });
  const complete: AIServiceRenew = { models: [], model_stream: { idle_timeout_ms: 1000 } };
  void ai.renew(complete);
  // @ts-expect-error 目录与版本必须成对
  void ai.renew({ models: [], catalog });
  // @ts-expect-error 版本不能独立提供
  void ai.renew({ models: [], expected_revision: 1 });
  // @ts-expect-error Relay schema 是启动资源
  void ai.renew({ models: [], relay: true });
  // @ts-expect-error 无配置服务不接受 renew 输入
  void new EnvService().renew({});
  // @ts-expect-error 自定义 Service 只接受声明的配置类型
  void new SearchService().renew({ max_items: "20" });
  void new Installed().renew({ max_items: 20 });
}
void check;
