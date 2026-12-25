/** 归档快照的公开投影；绑定 HTTP 和 RPC 时均只读，不创建执行器。 */
export const archive_views = ['', '/part', '/messages', '/configuration', '/interactions', '/context-usage'] as const;
