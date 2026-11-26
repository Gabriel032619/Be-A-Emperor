import {plan} from './core.mjs';
import {channelPolicy} from './settings.mjs';
export function planChannels(previous,{channels,settings,bindings,sharedScope,sharedOrigin,now=Date.now()}){
 const state={...previous,channelStates:{...(previous.channelStates??{})},incidents:[...(previous.incidents??[])]};
 for(const channel of channels.filter(c=>c.kind==='gateway')){
  const scope=channel.origin===sharedOrigin?sharedScope:channel.id;
  // Migrate the existing shared-channel episode without repeating its notification.
  if(channel.origin===sharedOrigin)state.incidents=state.incidents.map(i=>!i.channelId&&i.scope===sharedScope?{...i,channelId:channel.id,channelOrigin:channel.origin}:i);
  const old=state.channelStates[channel.id]??(channel.origin===sharedOrigin&&state.scope===scope?{scope:state.scope,episode:state.episode,mode:state.mode,policy:state.policy,policyGeneration:state.policyGeneration}:{});
  const policy=channelPolicy(settings,channel.origin),result=plan({...old,incidents:state.incidents.filter(i=>i.channelId===channel.id)},
   {quota:channel,scope,bindings,now,threshold:policy.thresholdCny,enabled:policy.enabled});
  const {incidents,...metadata}=result.state;state.channelStates[channel.id]={...metadata,origin:channel.origin};
  state.incidents=state.incidents.filter(i=>i.channelId!==channel.id).concat(incidents.map(i=>({...i,channelId:channel.id,channelOrigin:channel.origin})));
 }
 state.mode=Object.values(state.channelStates).some(s=>s.mode==='low')?'low':settings.enabled?'watching':'disabled';
 return state;
}
