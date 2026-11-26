import type {PluginServerContext} from '@getpaseo/plugin/server';
import type {PluginHandlerContext} from '@getpaseo/plugin/server';
type PaseoApi=PluginHandlerContext['paseo'];
import {start} from './server/runtime.ts';
import {startBindings} from './server/bindings.ts';
import {progress,targets} from './shared/progress.ts';
import {readProgress,targetWorkspaces} from './server/progress.ts';
import {contributeConfiguration} from './server/configuration.ts';
export default function contribute(server:PluginServerContext){
 let stopBindings:(()=>void)|undefined;
 const activate=(api:PaseoApi)=>{stopBindings??=startBindings(api);};
 server.handle(progress,readProgress);
 server.handle(targets,(_input,{paseo})=>{activate(paseo);return targetWorkspaces();});
 const hooks=[server.on('agent.created',(_event,{paseo})=>activate(paseo)),server.on('agent.turn_started',(_event,{paseo})=>activate(paseo))];
 const remove=contributeConfiguration(server),stop=start();
 return()=>{stopBindings?.();for(const h of hooks)h();remove();stop();};
}
