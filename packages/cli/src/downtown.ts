#!/usr/bin/env node
/** npm 两个独立别名都显式选择 Downtown，不依赖 shim 的文件名。 */
import { launch_native } from './shared/LaunchNative.js';
launch_native(['__downtown_server', ...process.argv.slice(2)]);
