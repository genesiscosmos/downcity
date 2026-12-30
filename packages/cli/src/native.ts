#!/usr/bin/env node
/** 通用 npm 包只在此选择平台，参数及退出状态原样交给 Go。单平台包直接指向二进制。 */
import { launch_native } from './shared/LaunchNative.js';
launch_native(process.argv.slice(2));
