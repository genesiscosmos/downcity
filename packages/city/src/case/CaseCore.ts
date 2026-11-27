/**
 * Case 原子事实内核。只依赖同步 CaseStore，不认识 Agent、模型、Group 或投递策略。
 * 认证作者由应用入口注入；授权、CAS、文本、引用、操作回执和通知来源在一次事务完成。
 */
import type { CaseStore, CaseTransaction } from "./types/CaseStore.js";
import type { CaseActor, CaseGrant, CaseIdentity, CaseObservation, CaseParticipant, CasePublishInput, CaseReceipt, CaseRecord, CaseSnapshot, CasePlace, CasePlaceVersion } from "./types/Case.js";
import { actor_key, append_record, authorize, canonical, decode, digest, identity, new_id, observations, participants, place, record, records, require_manager, require_publisher, validate_refs, validate_text, version } from "./CaseRepository.js";

/** 本地 Case 事实提交与共享读取入口。 */
export class CaseCore {
  constructor(readonly store: CaseStore) {
    if (store.durable !== true || store.schema_version !== 1) throw new Error("case_durable_store_required");
  }

  /** 只有真实 Human 可以创建意图根。 */
  create(workspace_id: string, actor: CaseActor, input: { /** 稳定创建键。 */ operation_key: string; /** 标题。 */ title: string; /** 原始意图。 */ intent: string }): CaseReceipt {
    if (actor.kind !== "human") throw new Error("case_human_intent_required");
    validate_text(input.intent); validate_text(input.title);
    return this.operation(workspace_id, actor, input.operation_key, { command: "create", input }, tx => {
      const session_id = new_id(); const record_id = new_id();
      const state: CaseIdentity = { session_id, workspace_id, type: "case", title: input.title, intent_record_id: record_id, sequence: 0, paused: false, generation: 1, archived: false };
      tx.run("INSERT INTO case_sessions(session_id, workspace_id, sequence, data) VALUES (?, ?, 0, ?)", session_id, workspace_id, canonical(state));
      const owner: CaseParticipant = { participant_id: actor_key(actor), kind: "human", actor_id: actor.id, revision: 1, sequence: 1, state: "active", generation: 1,
        grant: { read: true, speak: true, observe: true, create_place: true, publish_places: ["*"], manage: true }, auto_wake: false, max_wakes: 0 };
      this.save_participant(tx, session_id, owner);
      append_record(tx, state, { record_id, session_id, sequence: 1, kind: "intent", author: actor, text: input.intent, recipients: [], refs: [], created_at: Date.now() });
      tx.run("INSERT INTO case_delivery_progress(session_id, cursor) VALUES (?, 0)", session_id);
      return { session_id, record_id, sequence: 1 };
    });
  }

  /** 人类明确管理参与/授权；pending 绑定可在跨库失败后用同 creation_key 恢复。 */
  participate(workspace_id: string, session_id: string, actor: CaseActor, input: {
    /** 稳定管理操作键。 */ operation_key: string;
    /** 主体种类。 */ kind: "human" | "agent";
    /** 真实主体 ID。 */ actor_id: string;
    /** 预期当前参与修订，首次为 0。 */ expected_revision: number;
    /** 显式授予的最小权限。 */ grant: CaseGrant;
    /** 是否离开；离开会提高接收端代次。 */ leave?: boolean;
    /** 此主体是否允许自动唤醒。 */ auto_wake?: boolean;
    /** 此接收端最大自动执行次数。 */ max_wakes?: number;
  }): CaseReceipt {
    return this.commit(workspace_id, session_id, actor, input.operation_key, "participate", input, (tx, state, caller, value) => {
      require_manager(caller, actor);
      if (!input.actor_id.trim() || !["agent", "human"].includes(input.kind)) throw new Error("case_participant_invalid");
      if (input.kind === "agent" && input.grant.manage) throw new Error("case_agent_management_denied");
      const participant_id = `${input.kind}:${input.actor_id}`;
      const old = participants(tx, session_id).find(item => item.participant_id === participant_id);
      if ((old?.revision ?? 0) !== input.expected_revision) throw new Error("case_participant_revision_conflict");
      const generation = old ? old.generation + (input.leave || old.state === "left" ? 1 : 0) : 1;
      const work_id = old?.state !== "left" && !input.leave ? old?.work_id : undefined;
      const max_wakes = input.max_wakes ?? old?.max_wakes ?? 20;
      if (!Number.isSafeInteger(max_wakes) || max_wakes < 0) throw new Error("case_budget_invalid");
      this.save_participant(tx, session_id, { participant_id, kind: input.kind, actor_id: input.actor_id,
        revision: (old?.revision ?? 0) + 1, sequence: value.sequence, generation, work_id,
        state: input.leave ? "left" : input.kind === "human" || work_id ? "active" : "binding_pending",
        grant: structuredClone(input.grant), auto_wake: input.auto_wake ?? old?.auto_wake ?? false, max_wakes });
      value.text = `${participant_id}: ${input.leave ? "left" : "participation revised"}`;
      value.kind = "participant";
    }, true);
  }

  /** 可信宿主完成绑定；只引用已由 adapter 校验的普通 Work，不授予额外权限。 */
  bind(workspace_id: string, session_id: string, participant_id: string, expected_revision: number, generation: number, work_id: string): CaseReceipt {
    return this.operation(workspace_id, { kind: "runtime", id: "case_binding" }, `bind:${session_id}:${participant_id}:${generation}`, { session_id, participant_id, generation, work_id }, tx => {
      const state = identity(tx, session_id, workspace_id);
      const old = participants(tx, session_id).find(item => item.participant_id === participant_id);
      if (!old || old.revision !== expected_revision || old.generation !== generation || old.state !== "binding_pending" || state.archived) throw new Error("case_binding_stale");
      const value = this.new_record(state, { kind: "runtime", id: "case_binding" }, "participant", `${participant_id}: Work bound`);
      this.save_participant(tx, session_id, { ...old, revision: old.revision + 1, sequence: value.sequence, work_id, state: "active" });
      append_record(tx, state, value);
      return this.receipt(value);
    });
  }

  /** 公开表达与可选完整文本版本原子发布。 */
  publish(workspace_id: string, session_id: string, actor: CaseActor, input: CasePublishInput): CaseReceipt {
    validate_text(input.text);
    if (input.version) validate_text(input.version.text);
    return this.commit(workspace_id, session_id, actor, input.operation_key, "publish", input, (tx, state, caller, value) => {
      if (!caller.grant.speak) throw new Error("case_speak_denied");
      value.text = input.text; value.recipients = [...new Set(input.recipients ?? [])]; value.refs = structuredClone(input.refs ?? []);
      validate_refs(tx, session_id, value.refs, state.sequence);
      const members = participants(tx, session_id);
      for (const recipient of value.recipients) {
        const target = members.find(item => item.participant_id === recipient);
        if (!target || target.state === "left" || !target.grant.read) throw new Error("case_recipient_unavailable");
      }
      if (input.reply_to) { record(tx, session_id, input.reply_to); value.reply_to = input.reply_to; }
      if (!input.version) return;
      const current = place(tx, session_id, input.version.place_id);
      require_publisher(caller, current.place_id);
      if (current.revision !== input.version.expected_revision) throw new Error("case_place_revision_conflict");
      if (!["text/plain", "text/markdown"].includes(input.version.media_type)) throw new Error("case_media_type_invalid");
      const version_id = new_id();
      const material: CasePlaceVersion = { version_id, place_id: current.place_id, record_id: value.record_id, sequence: value.sequence,
        text: input.version.text, media_type: input.version.media_type, digest: digest(input.version.text), author: actor, refs: value.refs };
      tx.run("INSERT INTO case_place_versions(session_id, version_id, place_id, sequence, data) VALUES (?, ?, ?, ?, ?)", session_id, version_id, current.place_id, value.sequence, canonical(material));
      this.update_place(tx, session_id, current, { ...current, revision: current.revision + 1, current_version_id: version_id });
      value.kind = "version"; value.place_id = current.place_id; value.version_id = version_id;
    });
  }

  /** 稳定位置创建；不代表任何主体承接工作。 */
  create_place(workspace_id: string, session_id: string, actor: CaseActor, input: { /** 稳定键。 */ operation_key: string; /** 唯一名称。 */ name: string; /** 用途。 */ description: string }): CaseReceipt {
    validate_text(input.description);
    if (!input.name.trim() || input.name.length > 128) throw new Error("case_place_name_invalid");
    return this.commit(workspace_id, session_id, actor, input.operation_key, "create_place", input, (tx, state, caller, value) => {
      if (!caller.grant.create_place) throw new Error("case_create_place_denied");
      const material: CasePlace = { place_id: new_id(), name: input.name, description: input.description, revision: 0, current_version_id: null };
      tx.run("INSERT INTO case_places(session_id, place_id, name, revision, data) VALUES (?, ?, ?, 0, ?)", session_id, material.place_id, material.name, canonical(material));
      value.kind = "place"; value.place_id = material.place_id; value.text = input.description;
    });
  }

  /** 撤回发现入口，旧版本和引用始终保留。 */
  withdraw(workspace_id: string, session_id: string, actor: CaseActor, input: { /** 稳定键。 */ operation_key: string; /** 位置。 */ place_id: string; /** 已读修订。 */ expected_revision: number; /** 公开说明。 */ text: string }): CaseReceipt {
    return this.commit(workspace_id, session_id, actor, input.operation_key, "withdraw", input, (tx, state, caller, value) => {
      const current = place(tx, session_id, input.place_id); require_publisher(caller, input.place_id); validate_text(input.text);
      if (current.revision !== input.expected_revision) throw new Error("case_place_revision_conflict");
      this.update_place(tx, session_id, current, { ...current, revision: current.revision + 1, current_version_id: null });
      value.kind = "withdrawal"; value.place_id = input.place_id; value.text = input.text;
    });
  }

  /** 观察只属于自己，include_current 固定在本事务快照，不追随以后的 latest。 */
  observe(workspace_id: string, session_id: string, actor: CaseActor, input: {
    /** 稳定键。 */ operation_key: string; /** 修改已有观察时指定。 */ observation_id?: string;
    /** 首次为 0。 */ expected_revision: number; /** 是否启用。 */ enabled: boolean;
    /** 稳定位置。 */ place_id?: string; /** 稳定作者主体键。 */ author_id?: string;
    /** 机械事实类别。 */ kinds: CaseRecord["kind"][]; /** 包含各位置当前版本和当前匹配执行事实。 */ include_current?: boolean;
  }): CaseReceipt {
    return this.commit(workspace_id, session_id, actor, input.operation_key, "observe", input, (tx, state, caller, value) => {
      if (!caller.grant.observe || !input.kinds.length) throw new Error("case_observe_denied");
      if (input.place_id) place(tx, session_id, input.place_id);
      const old = input.observation_id ? observations(tx, session_id).find(item => item.observation_id === input.observation_id) : undefined;
      if (input.observation_id && !old || (old?.revision ?? 0) !== input.expected_revision || old && old.participant_id !== caller.participant_id) throw new Error("case_observation_revision_conflict");
      const observation: CaseObservation = { observation_id: old?.observation_id ?? new_id(), participant_id: caller.participant_id,
        revision: (old?.revision ?? 0) + 1, sequence: value.sequence, enabled: input.enabled,
        place_id: input.place_id, author_id: input.author_id, kinds: [...new Set(input.kinds)], current_record_ids: [] };
      if (input.include_current && input.enabled) {
        const all_places = tx.all("SELECT data FROM case_places WHERE session_id = ?", session_id).map(row => decode<CasePlace>(row)!);
        const candidates = all_places.flatMap(item => item.current_version_id ? [record(tx, session_id, version(tx, session_id, item.current_version_id).record_id)] : []);
        observation.current_record_ids = candidates.filter(item => matches(observation, item)).map(item => item.record_id);
      }
      tx.run("INSERT INTO case_observations(session_id, observation_id, revision, sequence, data) VALUES (?, ?, ?, ?, ?)", session_id, observation.observation_id, observation.revision, value.sequence, canonical(observation));
      value.kind = "observation"; value.text = observation.observation_id;
    });
  }

  /** 只暂停未来自动活动，不声称已停止在途执行。 */
  configure(workspace_id: string, session_id: string, actor: CaseActor, input: { /** 稳定键。 */ operation_key: string; /** 预期当前 sequence。 */ expected_sequence: number; /** 暂停。 */ paused: boolean; /** 归档。 */ archived: boolean }): CaseReceipt {
    return this.commit(workspace_id, session_id, actor, input.operation_key, "configure", input, (tx, state, caller, value) => {
      require_manager(caller, actor);
      if (state.sequence !== input.expected_sequence) throw new Error("case_revision_conflict");
      state.paused = input.paused; state.archived = input.archived; state.generation += 1;
      value.kind = "metadata"; value.text = input.archived ? "archived" : input.paused ? "automatic activity paused" : "automatic activity enabled";
    }, true);
  }

  /** 一致快照中的游标与事实来自同一事务。 */
  snapshot(workspace_id: string, session_id: string, actor: CaseActor): CaseSnapshot {
    return this.store.transaction(tx => {
      const state = identity(tx, session_id, workspace_id); authorize(tx, session_id, actor);
      return { identity: state, cursor: state.sequence, participants: participants(tx, session_id), observations: observations(tx, session_id),
        places: tx.all("SELECT data FROM case_places WHERE session_id = ? ORDER BY name", session_id).map(row => decode<CasePlace>(row)!),
        records: records(tx, session_id, 0, Number.MAX_SAFE_INTEGER) };
    });
  }

  /** 游标 keyset 续读，无进程内事件缺口；每页重新验证当前权限。 */
  watch(workspace_id: string, session_id: string, actor: CaseActor, after: number, limit = 100): { /** 事实页。 */ records: CaseRecord[]; /** 下一页游标。 */ cursor: number; /** 是否还有后续页。 */ has_more: boolean } {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error("case_cursor_invalid");
    return this.store.transaction(tx => {
      const state = identity(tx, session_id, workspace_id); authorize(tx, session_id, actor);
      if (after > state.sequence) throw new Error("case_cursor_ahead");
      const page = records(tx, session_id, after, limit);
      const cursor = page.at(-1)?.sequence ?? after;
      return { records: page, cursor, has_more: cursor < state.sequence };
    });
  }

  /** 精确版本读取；从不把 latest 偷换进已固定输入。 */
  read_version(workspace_id: string, session_id: string, actor: CaseActor, version_id: string): CasePlaceVersion {
    return this.store.transaction(tx => { identity(tx, session_id, workspace_id); authorize(tx, session_id, actor); return version(tx, session_id, version_id); });
  }

  /** 宿主完成日志的最小事实。来源验证由 adapter 负责，不包含任意 final/error text。 */
  execution(workspace_id: string, session_id: string, execution: NonNullable<CaseRecord["execution"]>): CaseReceipt {
    return this.operation(workspace_id, { kind: "runtime", id: "case_work" }, `result:${execution.delivery_id}`, { session_id, execution }, tx => {
      const state = identity(tx, session_id, workspace_id);
      const value = this.new_record(state, { kind: "runtime", id: "case_work", work_id: execution.work_id, turn_id: execution.turn_id }, "execution", `Work ${execution.status}`);
      value.execution = execution; append_record(tx, state, value); return this.receipt(value);
    });
  }

  /** 所有普通命令的授权、事实与幂等回执共用一个事务。 */
  private commit(workspace_id: string, session_id: string, actor: CaseActor, operation_key: string, command: string, input: unknown,
    apply: (tx: CaseTransaction, state: CaseIdentity, caller: CaseParticipant, value: CaseRecord) => void, allow_archived = false): CaseReceipt {
    return this.operation(workspace_id, actor, operation_key, { command, session_id, input }, tx => {
      const state = identity(tx, session_id, workspace_id); const caller = authorize(tx, session_id, actor);
      if (state.archived && !allow_archived) throw new Error("case_archived");
      const value = this.new_record(state, actor, "message", "");
      apply(tx, state, caller, value); append_record(tx, state, value); return this.receipt(value);
    }, tx => { identity(tx, session_id, workspace_id); authorize(tx, session_id, actor); });
  }

  /** 重试回执先核对读取身份，正文冲突永远不会重复执行。 */
  private operation(workspace_id: string, actor: CaseActor, operation_key: string, input: unknown, execute: (tx: CaseTransaction) => CaseReceipt, check?: (tx: CaseTransaction) => void): CaseReceipt {
    if (!operation_key.trim() || operation_key.length > 512) throw new Error("case_operation_key_invalid");
    const fingerprint = digest(canonical(input));
    const trusted_actor = `${actor_key(actor)}:${actor.work_id ?? ""}`;
    return this.store.transaction(tx => {
      check?.(tx);
      const old = tx.get("SELECT digest, receipt FROM case_operations WHERE workspace_id = ? AND actor_id = ? AND operation_key = ?", workspace_id, trusted_actor, operation_key);
      if (old) { if (old.digest !== fingerprint) throw new Error("case_operation_conflict"); return JSON.parse(String(old.receipt)) as CaseReceipt; }
      const receipt = execute(tx);
      tx.run("INSERT INTO case_operations(workspace_id, actor_id, operation_key, digest, receipt) VALUES (?, ?, ?, ?, ?)", workspace_id, trusted_actor, operation_key, fingerprint, canonical(receipt));
      return receipt;
    });
  }

  /** 参与修订永远追加。 */
  private save_participant(tx: CaseTransaction, session_id: string, participant: CaseParticipant): void {
    tx.run("INSERT INTO case_participants(session_id, participant_id, revision, sequence, data) VALUES (?, ?, ?, ?, ?)", session_id, participant.participant_id, participant.revision, participant.sequence, canonical(participant));
  }
  /** CAS 不允许覆盖其他人的发布。 */
  private update_place(tx: CaseTransaction, session_id: string, old: CasePlace, next: CasePlace): void {
    if (tx.run("UPDATE case_places SET revision = ?, data = ? WHERE session_id = ? AND place_id = ? AND revision = ?", next.revision, canonical(next), session_id, old.place_id, old.revision) !== 1) throw new Error("case_place_revision_conflict");
  }
  /** 一次命令只产生一条共同事实。 */
  private new_record(state: CaseIdentity, actor: CaseActor, kind: CaseRecord["kind"], text: string): CaseRecord {
    return { record_id: new_id(), session_id: state.session_id, sequence: state.sequence + 1, kind, author: structuredClone(actor), text, recipients: [], refs: [], created_at: Date.now() };
  }
  /** 稳定事实引用作为命令回执。 */
  private receipt(value: CaseRecord): CaseReceipt {
    return { session_id: value.session_id, record_id: value.record_id, sequence: value.sequence,
      ...(value.place_id ? { place_id: value.place_id } : {}), ...(value.version_id ? { version_id: value.version_id } : {}),
      ...(value.kind === "observation" ? { observation_id: value.text } : {}) };
  }
}

/** 机械观察只匹配已有字段，不评价语义质量。 */
export function matches(observation: CaseObservation, value: CaseRecord): boolean {
  return observation.enabled && observation.kinds.includes(value.kind)
    && (!observation.place_id || observation.place_id === value.place_id)
    && (!observation.author_id || observation.author_id === (value.execution ? `agent:${value.execution.agent_id}` : actor_key(value.author)));
}
