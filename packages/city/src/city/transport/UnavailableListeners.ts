/** 请求驱动宿主由平台提供入口，不能在请求内创建监听端口。 */
export function create_node_http_server(): never {
  throw new Error("host_unavailable: HTTP listeners require a server host");
}

/** 不创建伪连接或伪造监听成功。 */
export function start_rpc_server(): never {
  throw new Error("host_unavailable: RPC listeners require a server host");
}
