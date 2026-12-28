/** 宿主在独立存储域持有 Block 创建的会话地址。普通业务 KV 不能用来声明归属。 */
import { createHash, randomUUID } from 'node:crypto';
import type { SessionType } from '@downcity/type';
import type { BindSessions, InstanceSession } from '../../block/authoring/InstanceSessions.js';
import type { BlockHostSystem, BlockHostSessionTurn } from '../../block/index.js';
import type { CityBlockRuntimeOptions } from '../types/CityBlockRuntime.js';

/** 普通会话按安装核验归属；获宿主授权的渠道实例仍须核验真实 Channel 类型。 */
export function bind_instance_sessions(options: CityBlockRuntimeOptions, system: BlockHostSystem,
  block_id: string, installation: string | undefined, signal: AbortSignal, channel: boolean): BindSessions {
  const owners = () => options.storage.open_scope(['city','session-owners',block_id,installation ?? 'shared']).files;
  return (agent_id, guard) => {
    function check(write: boolean) {
      signal.throwIfAborted();
      guard(write);
    }
    function key(id: string, type: SessionType) {
      return createHash('sha256').update(JSON.stringify([agent_id,type,id])).digest('hex');
    }
    async function resolve(id: string, type: SessionType) {
      check(false);
      if (typeof id !== 'string' || !id || (type !== 'chat' && type !== 'work')) throw new Error('invalid_session_address');
      if (!channel && !await owners().path_exists(key(id,type))) throw new Error('block_session_not_owned');
      const agent = options.runtime_access.get_agent(agent_id);
      if (!agent) throw new Error('block_agent_unavailable');
      const storage = await agent.sessions.read_session_storage(id,type);
      const meta = await storage.read_metadata();
      check(false);
      if (meta.session_id !== id || meta.agent_id !== agent_id || meta.type !== type || meta.execution_profile ||
          (channel && (type !== 'chat' || meta.kind !== 'channel'))) throw new Error('block_session_not_owned');
      return meta;
    }
    async function get(id: string, type: SessionType = 'chat'): Promise<InstanceSession> {
      const {kind} = await resolve(id,type);
      const prompt: InstanceSession['prompt'] = async input => {
        check(true);
        const {actor,query,request_id} = structuredClone(input);
        if (request_id !== undefined && (typeof request_id !== 'string' || !request_id.trim())) throw new Error('invalid_request_id');
        if (actor !== undefined && (!channel || actor.kind !== 'user' || typeof actor.user_id !== 'string' || !actor.user_id)) throw new Error('block_actor_denied');
        if (!channel && typeof query !== 'string') throw new Error('block_text_required');
        const meta = await resolve(id,type);
        check(true);
        const turn = await system.prompt_agent_session({agent_id,session_id:id,type,workspace_id:meta.workspace_id ?? undefined,
          actor: actor ? {kind:'user',user_id:actor.user_id} : {kind:'runtime',namespace:'block',object_id:JSON.stringify([block_id,installation])},
          query,request_id});
        // 渠道释放时仍需停止已受理的轮次。普通引用不能在释放后控制会话。
        return Object.freeze<BlockHostSessionTurn>({
          ...turn,
          async stop() {
            if (!channel || !signal.aborted) check(true);
            await turn.stop();
          },
          subscribe(subscriber) {
            check(false);
            const unsubscribe = turn.subscribe(subscriber);
            signal.addEventListener('abort', unsubscribe, { once: true });
            return () => {
              signal.removeEventListener('abort', unsubscribe);
              unsubscribe();
            };
          },
        });
      };
      const messages: NonNullable<InstanceSession['messages']> = async ({before_sequence, limit, max_bytes} = {}) => {
        await resolve(id, type);
        check(false);
        return system.read_agent_session_messages({ agent_id, session_id: id, type, before_sequence, limit, max_bytes });
      };
      return Object.freeze({id,type,kind,prompt,...(channel ? {messages} : {}),async send(message: string, request_id: string = randomUUID()) {
        if (typeof message !== 'string') throw new Error('block_text_required');
        const turn = await prompt({query:message,request_id});
        void turn.finished.catch(()=>{});
        return {request_id,turn_id:turn.turn_id};
      }});
    }
    return {
      get,
      async create({type='chat',kind=type,workspace_id}={}) {
        check(true);
        if ((type !== 'chat' && type !== 'work') || (channel ? type !== 'chat' || kind !== 'channel' : kind !== type)) throw new Error('block_session_kind_denied');
        const {session_id} = await system.create_agent_session({agent_id,type,kind,workspace_id});
        if (!channel) await owners().write_file_atomically(key(session_id,type),'1');
        return get(session_id,type);
      },
    };
  };
}
