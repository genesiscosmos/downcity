/** City 交互服务。公开注册对象仅承载生命周期；受信客户端管理端口不能通过模型工具获得。 */
import { CityInteractionManagement } from '../../CityInteractionManagement.js';
import type { ChannelInteraction, ChannelInteractionItem } from '../../../../block/types/BlockInteraction.js';
import { interaction_index, interaction_page, interaction_query } from './InteractionPage.js';
import { InteractionDefinition } from './InteractionDefinition.js';
import { notice_schema, update_reference_schema } from './InteractionSchema.js';
import { z } from 'zod';
import { SessionInteractions, type Agent, type AgentWorkHost, type AgentInteraction } from '@downcity/agent';
import type { SessionInteractionResponse } from '@downcity/type';
import type { BlockStorage } from '@/block/index.js';
import { BlockRequests, type BlockRequest } from './BlockRequests.js';

/** 查询条件只收窄宿主已有的访问范围。 */
export interface InteractionFilter {
  /** 只选择该 Agent 的执行请求。 */
  agent_id?: string;
  /** 只选择准确的来源会话，不沿委派关系展开。 */
  session_id?: string;
  /** 不指定时查询待处理请求。 */
  status?: string;
}

/** 受信客户端的决定；不能从客户端传入执行目标。 */
export interface InteractionAnswer {
  /** 由来源分区生成并在提交时重新解析的请求身份。 */
  interaction_id: string;
  /** 按原始请求类型核验的用户决定。 */
  response: SessionInteractionResponse;
  /** 客户端展示的脱敏请求，可用于拒绝过期提交。 */
  expected_request?: string;
}

export type InteractionEntry = (BlockRequest & {
  /** 无 Session 的原生 Block 确认。 */
  kind: 'block';
}) | (AgentInteraction & {
  /** 由工具执行等待的请求。 */
  kind: 'session';
  /** 实际执行者的稳定身份。 */
  agent_id: string;
  /** City 唯一标识，包含来源分区，历史副本不会指向在线执行。 */
  interaction_id: string;
  /** 交互分区提交的当前状态。 */
  status: string;
  /** 首次请求时间，毫秒。 */
  created_at: number;
});

const source_identity = z.tuple([z.string(), z.string(), z.string(), z.string(), z.string()]);

/** 仅编码原请求的完整来源。地址不授予权限，提交时重新读取原请求与运行态。 */
export function session_interaction_id(agent_id: string, reference: AgentInteraction['reference']): string {
  const { session_type, session_id, turn_id, interaction_id } = reference;
  const address = source_identity.parse([agent_id, session_type, session_id, turn_id, interaction_id]);
  return `session:${Buffer.from(JSON.stringify(address)).toString('base64url')}`;
}


type HistoryReader = Parameters<NonNullable<AgentWorkHost['bind_interaction_reader']>>[0];

/** 每个 City 实例持有自己的服务；分区与工具等待点共用事务。 */
export class InteractionBlock {
  /** 平台身份、授权快照和响应校验与本 City 的交互分区共用生命周期。 */
  private readonly management = new CityInteractionManagement(id => this.agents.get(id));

  drain_interactions() { return this.management.drain_interactions(); }

  /** 渠道只能提交带真实身份的响应，不获得 Desktop 的直接审批或私密提交入口。 */
  channel(signal: AbortSignal, check: () => void): ChannelInteraction {
    function supported(item: AgentInteraction): item is AgentInteraction & ChannelInteractionItem {
      return item.reference.session_type === 'chat' || item.reference.session_type === 'work';
    }
    const active = () => { signal.throwIfAborted(); check(); };
    function track(release: () => void) {
      const stop = () => {
        signal.removeEventListener('abort', stop);
        release();
      };
      signal.addEventListener('abort', stop, { once: true });
      return stop;
    }
    return Object.freeze<ChannelInteraction>({
      register_management: (authority, drain) => {
        active();
        return track(this.management.register(authority, drain));
      },
      management_snapshot: async () => { active(); return this.management.snapshot(); },
      create_actor: async input => { active(); return this.management.create_actor(input); },
      present: async input => { active(); return this.management.present(input); },
      respond: async input => { active(); await this.management.respond(input); },
      list: async ({ agent_id }) => {
        active();
        if (!this.agents.has(agent_id)) throw new Error('interaction_agent_unavailable');
        const pending = await this.entries({ agent_id });
        pending.sort((a, b) => a.created_at - b.created_at || a.interaction_id.localeCompare(b.interaction_id));
        active();
        return pending.flatMap(item => item.kind === 'session' && supported(item) ? [structuredClone(item)] : []);
      },
      subscribe: ({ agent_id, listener }) => {
        active();
        const agent = this.agents.get(agent_id);
        if (!agent) throw new Error('interaction_agent_unavailable');
        return track(agent.interactions.subscribe(change => {
          if (!signal.aborted && this.agents.get(agent_id) === agent) {
            listener(change.type === 'updated' && supported(change.item) ? structuredClone(change.item) : undefined);
          }
        }));
      },
    });
  }

  private readonly readers = new WeakMap<Agent, HistoryReader>();
  bind_reader(agent: Agent, read: HistoryReader) { this.readers.set(agent, read); }
  private readonly sessions = new WeakMap<object, SessionInteractions>();
  private readonly listeners = new Set<() => void>();
  private readonly requests = new BlockRequests(() => this.definition.changed());
  readonly definition: InteractionDefinition;

  constructor(private readonly agents: ReadonlyMap<string, Agent>, history?: () => BlockStorage['files'],
    notice_records?: () => BlockStorage['records']) {
    this.definition = new InteractionDefinition(this.requests, () => this.changed(), history, notice_records);
  }

  /** 角标和 Inbox 共享统计口径，查询统计无需生成完整展示快照。 */
  async summary() { return this.definition.summary(); }

  /** 返回独立副本，避免受信的进程内客户端修改共享缓存。 */
  async inbox() { return structuredClone(await this.definition.read_snapshot()); }

  /** 本机受信应用可发布 City 更新；业务 Block 仍经宿主绑定其真实来源。 */
  async notify(input: z.infer<typeof notice_schema>) {
    const notice = notice_schema.parse(input);
    await this.definition.publish({ block_id: 'interaction', source_kind: 'block' },
      { ...notice, outcome: notice.outcome ?? 'info', scope: 'inbox', kind: 'update' });
    return { status: 'published' as const };
  }

  mark_read(input: z.infer<typeof update_reference_schema>) { return this.definition.mark_read(input); }
  dismiss(input: z.infer<typeof update_reference_schema>) { return this.definition.dismiss(input); }

  readonly open_session: NonNullable<AgentWorkHost['open_interactions']> = (owner, options) => {
    const partition = new SessionInteractions(options);
    this.sessions.set(owner, partition);
    return partition;
  };

  request(block_id: string, title: string, signal: AbortSignal) {
    return this.requests.request(block_id, title, signal);
  }

  /** 私密输入只绑定当前运行中的实例；不进入 Session 的引用表。 */
  request_secret(block_id: string, title: string, question: string, signal: AbortSignal, save: (value: string) => Promise<void>) {
    return this.requests.request(block_id, title, signal, { question, save });
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private changed() {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* 通知失败不改变已持久化的决定。 */ }
    }
  }

  /** 公开查询只交付一页索引；渠道内部仍按绑定的 Agent 读取完整待办。 */
  async list(input: z.input<typeof interaction_query> = {}) {
    const query = interaction_query.parse(input);
    return interaction_page((await this.entries(query)).map(interaction_index), query);
  }

  /** 仅供宿主调用。先按持久会话归属过滤，再排序分页，保证游标不会泄露不可见项。 */
  async list_visible(input: z.input<typeof interaction_query>, visible: InteractionVisibility) {
    const query = interaction_query.parse(input);
    if (!query.agent_id) throw Error('Agent required');
    const entries = (await this.entries(query)).filter(item => item.kind === 'session');
    const allowed = await visible(query.agent_id, entries.map(item => item.reference));
    return interaction_page(entries.filter(item => allowed.has(item.reference.session_id)).map(interaction_index), query);
  }

  private async entries(input: InteractionFilter): Promise<InteractionEntry[]> {
    const status = input.status ?? 'pending';
    const entries: InteractionEntry[] = [];
    if (input.agent_id === undefined && input.session_id === undefined) {
      const requests = status === 'pending' ? await this.requests.pending() : await this.requests.list();
      for (const item of requests) {
        if (item.status === status) entries.push({ ...item, kind: 'block' });
      }
    }
    for (const [agent_id, agent] of this.agents) {
      if (input.agent_id !== undefined && input.agent_id !== agent_id) continue;
      const read = this.readers.get(agent);
      if (!read) throw new Error('interaction_partition_unavailable');
      const items = await read(status === 'pending' ? undefined : { status, session_id: input.session_id });
      if (this.agents.get(agent_id) !== agent) continue;
      for (const item of items) {
        if (input.session_id !== undefined && input.session_id !== item.reference.session_id) continue;
        entries.push(this.project(agent, item));
      }
    }
    return entries;
  }

  /** 复制历史可能保留工具 ID。City 地址包含完整执行来源，不依赖当前打开的 Chat。 */
  private project(agent: Agent, item: AgentInteraction): InteractionEntry {
    const { session_id, session_type, turn_id, interaction_id } = item.reference;
    const owner = agent.sessions.peek(session_id, session_type);
    const can_respond = item.interaction.status === 'pending' && !!owner
      && !!this.sessions.get(owner)?.can_respond(interaction_id, turn_id);
    return { ...item, kind: 'session', agent_id: agent.id, can_respond,
      interaction_id: session_interaction_id(agent.id, item.reference),
      status: item.interaction.status, created_at: item.interaction.request.created_at };
  }

  async get(id: string): Promise<InteractionEntry> {
    if (!id.startsWith('session:')) {
      const block = await this.requests.get(id);
      if (!block) throw new Error('interaction_unavailable');
      return { ...block, kind: 'block' };
    }
    const [agent_id, session_type, session_id, turn_id, interaction_id] = source_identity.parse(
      JSON.parse(Buffer.from(id.slice(8), 'base64url').toString('utf8')));
    const agent = this.agents.get(agent_id);
    if (!agent) throw new Error('interaction_unavailable');
    const hits = await this.readers.get(agent)?.({ session_type, session_id, turn_id, interaction_id });
    if (hits?.length !== 1 || this.agents.get(agent_id) !== agent) throw new Error('interaction_unavailable');
    const item = this.project(agent, hits[0]!);
    if (item.interaction_id !== id) throw new Error('interaction_unavailable');
    return item;
  }

  private partition(item: Extract<InteractionEntry, {kind: 'session'}>) {
    const { session_id, session_type, turn_id } = item.reference;
    const owner = this.agents.get(item.agent_id)?.sessions.peek(session_id, session_type);
    const runtime = owner && this.sessions.get(owner);
    if (!runtime?.can_respond(item.reference.interaction_id, turn_id)) throw new Error('interaction_unavailable');
    return runtime;
  }

  async respond(input: InteractionAnswer) {
    const item = await this.get(input.interaction_id);
    const { response, expected_request } = input;
    if (item.kind === 'block') {
      if (response.type !== 'confirm' || !['resolved','denied'].includes(response.outcome) || response.payload !== null) throw new Error('interaction_invalid_decision');
      await this.requests.finish(item.interaction_id, response.outcome);
      return;
    }
    await this.partition(item).respond({ interaction_id: item.reference.interaction_id, expected_turn_id: item.reference.turn_id, expected_request, response });
  }

  async submit_private(input: InteractionAnswer) {
    const item = await this.get(input.interaction_id);
    if (item.kind === 'block') {
      const answer = z.strictObject({ type: z.literal('question'), outcome: z.literal('resolved'),
        payload: z.strictObject({ answers: z.tuple([z.strictObject({ question_id: z.literal('secret'), value: z.string() })]) }) }).safeParse(input.response);
      if (!item.question || !answer.success) throw new Error('interaction_private_invalid');
      return this.requests.submit_private(item.interaction_id, answer.data.payload.answers[0].value);
    }
    await this.partition(item).submit_private_question({ interaction_id: item.reference.interaction_id, expected_turn_id: item.reference.turn_id,
      expected_request: input.expected_request, response: input.response });
  }

  async cancel(id: string) {
    const item = await this.get(id);
    if (item.kind === 'block') return this.requests.finish(id, 'cancelled');
    return this.partition(item).cancel(item.reference.interaction_id, item.reference.turn_id);
  }
}

/** 由宿主提供的单次请求授权判定，不能从客户端输入恢复。 */
export type InteractionVisibility = (agent_id: string, references: readonly AgentInteraction['reference'][]) => Promise<ReadonlySet<string>>;
