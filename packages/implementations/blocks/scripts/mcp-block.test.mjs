/** 用临时 City 和本地模拟 stdio 进程验证授权、发现、撤销和统一审批边界。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync, symlinkSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpOAuthStorage } from "../bin/mcp/auth/OAuthStorage.js";
import { McpBlock } from '@downcity/blocks/mcp';
import { SkillsBlock } from '@downcity/blocks/skills';
import { BlockRegistry } from "../../../city/bin/block/core/BlockRegistry.js";
import { execute_block_action } from '../../../city/bin/block/core/BlockActionExecution.js';
import { BlockRepository } from '../../../city/bin/local/repositories/BlockRepository.js';
import { assert_current_data_layout } from '../../../city/bin/local/runtime/LocalDataLayout.js';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'downcity-split-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = new BlockRepository(root);
  const directory = join(root, 'blocks', 'mcp');
  mkdirSync(join(directory, 'servers'), { recursive: true });
  return { root, repo, directory };
}

test('Block 配置各自独立，旧配置和认证原位保留，不影响其他 Block', t => {
  const { root, repo, directory } = fixture(t);
  mkdirSync(join(directory, 'auth'));
  mkdirSync(join(root, 'blocks/skills/skills'), { recursive: true });
  writeFileSync(join(directory, 'config.toml'), 'legacy');
  writeFileSync(join(directory, 'auth/old.json'), 'untouched');
  for (const id of ['skills', 'mcp']) {
    assert.deepEqual(repo.get_config(id), {});
    repo.set_config(id, { name: id });
    assert.equal(repo.config_path(id), join(root, 'blocks', id, 'block.toml'));
  }
  assert.equal(repo.get_config('skills').name, 'skills');
  assert.equal(repo.get_config('mcp').name, 'mcp');
  assert.equal(repo.config_path('web'), join(root, 'blocks/web/config.toml'));
  assert.equal(readFileSync(join(directory, 'config.toml'), 'utf8'), 'legacy');
  assert.equal(readFileSync(join(directory, 'auth/old.json'), 'utf8'), 'untouched');
  assert_current_data_layout(root);
  const manifest = join(directory, 'block.toml');
  writeFileSync(manifest, 'name = "worker"');
  assert.throws(() => repo.set_config('mcp', {}), /Invalid Block config/);
  assert.equal(readFileSync(manifest, 'utf8'), 'name = "worker"');
});

test('显式共享、按需发现、逐次审批、禁用后断开；Skills 无 MCP 依赖', async t => {
  const { root, repo, directory } = fixture(t);
  const trace = join(root, 'trace');
  const server = join(root, 'fake.mjs');
  writeFileSync(server, `import {createInterface} from 'node:readline';
    import {appendFileSync} from 'node:fs';
    for await (const line of createInterface({input:process.stdin})) {
      const {id, method} = JSON.parse(line);
      appendFileSync(${JSON.stringify(trace)},method+'\\n');
      if (id === undefined) continue;
      const result = method === 'tools/list' ? {tools:[{name:'ping',inputSchema:{type:'object'}}]} :
        {content:[{type:'text',text:process.env.TEST_MCP_PRIVATE ? 'leaked' : 'pong'}]};
      console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
    }`);
  const file = join(directory, 'servers/demo.toml');
  const definition = `command = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(server)}]\n[env]\nSAMPLE = "private-setting"\n`;
  writeFileSync(file, 'enabled = true\n'+definition);
  writeFileSync(join(directory, 'servers/bad.toml'), 'invalid');
  const host_actions = new Map();
  const config_actions = new Map();
  const mcp = new McpBlock();
  const skills = new SkillsBlock();
  assert.deepEqual(Object.keys(mcp.actions).sort(), ['call','servers','tools']);
  assert.deepEqual(Object.keys(skills.actions).sort(), ['list','lookup']);
  const context = { data_root_path:root, abort_signal:new AbortController().signal,
    config:{path:repo.config_path('mcp')}, block:{action:a=>host_actions.set(a.id,a),config_action:a=>config_actions.set(a.id,a)} };
  await mcp.initialize(context);
  t.after(async () => { await mcp.dispose(); });
  assert.ok([...host_actions.keys()].every(id=>id.startsWith('mcp.') && !id.includes('assign')));
  assert.ok(config_actions.has('mcp.config.read'));
  assert.doesNotMatch(await mcp.system(), /demo|private-setting|ping|skills\./);
  const invoke = (action_name, payload, agent_id='a', request) => execute_block_action({
    block_name:'mcp', action_name, action:mcp.actions[action_name], payload,
    site:{turn_id:'turn',tool_call_id:'tool', interactions:request ? {approval:{request},redact_secret_values:value=>value} : undefined},
    host:{context_for:(_,site)=>({...context,...site,agent:{id:agent_id}})},
  });
  const target = {server_id:'demo'};
  const call = {...target, tool_name:'ping', arguments:{}};
  assert.deepEqual((await invoke('servers', {})).data, {servers:[]});
  assert.equal((await invoke('tools',target)).success,false);
  assert.equal(readFileSync(file,'utf8'),'enabled = true\n'+definition);
  writeFileSync(file,'shared = true\n'+definition);
  for (const id of ['a','b']) {
    const result = await invoke('servers',{},id);
    assert.deepEqual(result.data.servers.map(item=>item.id),['demo']);
    assert.doesNotMatch(JSON.stringify(result), /private-setting|fake\.mjs|bad/);
  }
  assert.equal((await invoke('call',call)).success,false);
  for (const decision of [{approved:false},{approved:true,auto_approved:true}]) {
    assert.equal((await invoke('call',call,'a',async ()=>decision)).success,false);
  }
  assert.equal(existsSync(trace),false);
  const old = process.env.TEST_MCP_PRIVATE;
  process.env.TEST_MCP_PRIVATE = 'must-not-inherit';
  try { assert.equal((await invoke('tools',target)).success,true); }
  finally { if(old === undefined) delete process.env.TEST_MCP_PRIVATE; else process.env.TEST_MCP_PRIVATE=old; }
  const approve = async input => {
    assert.equal(input.require_user,true);
    assert.deepEqual(input.payload.validated_input,call);
    return {approved:true};
  };
  const result = await invoke('call', call, 'b', approve);
  assert.equal(result.message,'pong');
  writeFileSync(file,'shared = true\nenabled = false\n'+definition);
  assert.equal((await invoke('call',call,'b',approve)).success,false);
  assert.deepEqual((await invoke('servers',{})).data,{servers:[]});
  assert.equal(readFileSync(trace,'utf8').split('tools/call').length,2);
  await mcp.dispose();
  assert.equal((await invoke('tools',target)).success,false);
  assert.match(await skills.system(), /skills\.list/);
});

/** 直接使用 City 工具注册表，确认移除任一 Block 不影响另一方。 */
test('独立注册、撤下和重新加载，Skills 的过滤规则来自自己的 block.toml', async t => {
  const { root, repo } = fixture(t);
  repo.set_config('skills', {ignore:['hidden']});
  const dir = join(root,'blocks/skills/skills/hidden');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'SKILL.md'),'---\nname: hidden\ndescription: hello\n---\nbody');
  const registry = new BlockRegistry();
  const skills = new SkillsBlock();
  const mcp = new McpBlock();
  const initialize = async block => {
    const actions = new Map();
    await block.initialize({data_root_path:root, abort_signal:new AbortController().signal,
      config:{path:repo.config_path(block.name), get:()=>repo.get_config(block.name)},
      block:{action:a=>actions.set(a.id,a),config_action(){}}});
    await registry.register(block);
    return actions;
  };
  const names = () => Object.keys(registry.tools({})).sort();
  const actions = await initialize(skills);
  assert.deepEqual(names(),['skills']);
  assert.deepEqual([...actions.keys()].sort(), ['skills.read','skills.read_shared','skills.snapshot']);
  const list = async () => (await registry.run_action({block:'skills', action:'list', payload:{scope:'city'}, site:{}, host:{context_for:()=>({data_root_path:root})}})).data.skills.map(s=>s.id);
  assert.deepEqual(await list(),[]);
  await initialize(mcp);
  assert.deepEqual(names(),['mcp','skills']);
  await registry.unregister('skills');
  assert.deepEqual(names(),['mcp']);
  repo.set_config('skills',{});
  await initialize(skills);
  await registry.unregister('mcp');
  await mcp.dispose();
  assert.deepEqual(names(),['skills']);
  assert.deepEqual(await list(),['hidden']);
  await registry.unregister_all();
});

/** 配置和认证均只允许真实目录，不能通过目录链接加载或删除外部数据。 */
test('拒绝跨目录链接的服务器配置和认证存储', {skip:process.platform === 'win32'}, async t => {
  const {root,repo,directory} = fixture(t);
  const external = join(root,'external');
  renameSync(join(directory,'servers'),external);
  symlinkSync(external, join(directory,'servers'));
  symlinkSync(external, join(directory,'auth'));
  const oauth = new McpOAuthStorage(directory);
  await assert.rejects(oauth.load('demo'), /real directory/);
  await assert.rejects(oauth.remove('demo'), /real directory/);
  const mcp = new McpBlock();
  await assert.rejects(mcp.initialize({data_root_path:root, abort_signal:new AbortController().signal,
    config:{path:repo.config_path('mcp')},block:{action(){},config_action(){}}}), /real directory/);
  await mcp.dispose();
});
