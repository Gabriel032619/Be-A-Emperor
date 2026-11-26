import type { PluginServerContext } from '@getpaseo/plugin/server';
import { start } from './server/runtime.ts';
export default function contribute(_server:PluginServerContext){return start();}
