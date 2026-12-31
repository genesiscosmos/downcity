/** Agent 和远程 Agent 共用只读历史、分页、归档及已打开引用的语义。 */
import type { Agent } from '@downcity/agent';
import type { RemoteAgentCore } from '../remote/RemoteAgentCore.js';
import type { SessionBinding } from './CitySessions.js';
import type { actor_reference } from './SessionReference.js';
import { ResourceError } from '../local/resources/ResourceError.js';

export function actor_sessions(signal: AbortSignal, resolve: () => Agent | RemoteAgentCore, reference: ReturnType<typeof actor_reference>,
  read_active: SessionBinding['read']): Pick<SessionBinding, 'read' | 'archive' | 'list' | 'open'> {
  return {
    async read(id, type, archived, paging) {
      if (!archived) return read_active(id, type, false, paging);
      const view = await resolve().sessions.read_archived(id);
      if (!view.archived || view.session_id !== id || view.metadata.type !== type) {
        throw new ResourceError('resource_not_found', 'Archived Session unavailable', 3);
      }
      signal.throwIfAborted();
      return view.messages(paging);
    },
    async archive({ id, type, operation_id, root_session_id, workspace_id, kind }) {
      if (workspace_id !== undefined || kind !== undefined) throw new ResourceError('capability_missing', 'Archive address checks require a local City connection', 5);
      return resolve().sessions.archive({ id, type, operation_id, root_session_id });
    },
    list: (input, archived) => archived ? resolve().sessions.archived(input) : resolve().sessions.list(input),
    async open(id, type) {
      const session = await resolve().sessions.get(id, type);
      return reference(session);
    },
  };
}
