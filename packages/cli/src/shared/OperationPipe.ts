/** 本机 Runtime 共用请求管道：Unix 使用 fd 3，Windows 核对固定的私有管道格式。 */
import { createConnection, Socket } from 'node:net';
import { readFileSync } from 'node:fs';

/** 子进程参数只包含临时管道名称，凭据不进入命令行。 */
export async function read_request(): Promise<string> {
  if (process.platform !== 'win32') return readFileSync(3, 'utf8');
  const socket = open_terminal_channel().setEncoding('utf8');
  socket.setTimeout(30000, () => socket.destroy(Error('Local request timeout')));
  let data = '';
  try {
    for await (const chunk of socket) {
      data += chunk;
      if (data.endsWith('\n')) return data;
    }
    throw Error('Incomplete local request');
  } finally { socket.destroy(); }
}

/** 双向请求保留独立的终端和标准流，Windows 与单向操作共用私有管道命名规则。 */
export function open_terminal_channel(): Socket {
  if (process.platform !== 'win32') return new Socket({ fd: 3, readable: true, writable: true });
  const address = process.argv[2] ?? '';
  if (!/^\\\\\.\\pipe\\downcity-command-[a-f0-9]{32}$/u.test(address)) throw Error('Invalid local pipe');
  return createConnection(address);
}
