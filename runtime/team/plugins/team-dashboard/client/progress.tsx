import {useEffect,useState} from 'react';
import {Pressable,ScrollView,Text,View} from 'react-native';
import {useRpc,type PluginWorkspacePanelProps} from '@getpaseo/plugin/client';
import {openResourceFile} from './web.ts';
import {progress,type Progress,type Department} from '../shared/progress.ts';
const statuses:Record<string,string>={running:'执行中',idle:'空闲',permission:'待权限',error:'异常',unassigned:'未派发',closed:'已关闭',unknown:'待同步'};
const groups=[['decision','决策与调度'],['execution','执行部门'],['observation','监督与保障'],['review','独立核查'],['replaced','被替代区']];
const time=(v:string|null)=>v?new Date(v).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,hour:'2-digit',minute:'2-digit'}):'—';
export function DepartmentProgress({workspaceId,theme,navigation,host}:PluginWorkspacePanelProps){
 const read=useRpc(progress),[data,setData]=useState<Progress|null>(null),[error,setError]=useState<string|null>(null);
 useEffect(()=>{let active=true,timer:ReturnType<typeof setTimeout>;setData(null);setError(null);const refresh=async()=>{try{const next=await read({workspaceId});if(active){setData(next);setError(null);}}catch{if(active)setError('暂时无法同步，正在重试');}finally{if(active)timer=setTimeout(refresh,5000);}};void refresh();return()=>{active=false;clearTimeout(timer);};},[read,workspaceId]);
 const c=theme.colors;const stale=!!error||!data?.connected||Date.now()-Date.parse(data.serverTime)>30000;
 const card=(d:Department)=>{const color=d.status==='running'?c.statusSuccess:d.status==='error'?c.statusDanger:d.status==='permission'?c.statusWarning:c.foregroundMuted;
  const isResource=d.role==='resources'&&!!d.resourceFile;
  const open=()=>{if(isResource){try{openResourceFile(host.id,workspaceId,d.resourceFile!);}catch{setError('请在 Paseo 桌面端打开礼部资源文件');}}else navigation?.openAgent({agentId:d.id,serverId:host.id});};
  return <View key={d.id} style={{gap:5}}><Pressable accessibilityRole="button" accessibilityLabel={d.label+'，'+(statuses[d.status]??d.status)+(isResource?'，打开资源文件':'，查看会话')} disabled={d.status==='unassigned'||!navigation} onPress={open} style={{backgroundColor:c.surface1,borderColor:c.border,borderWidth:1,borderRadius:8,padding:11,gap:6,opacity:stale?.65:1}}>
   <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:6}}><Text style={{color:c.foreground,fontSize:12,fontWeight:'600',flexShrink:1}}>{d.label}</Text><Text style={{color,fontSize:10}}>{statuses[d.status]??d.status}</Text></View>
   {d.currentTask?<Text numberOfLines={1} style={{color:c.accent,fontSize:10}}>关联工单 · {d.currentTask}</Text>:null}
   <Text numberOfLines={3} style={{color:c.foregroundMuted,fontSize:11,lineHeight:17}}>{isResource?'点击打开 TXT · 自然语言填写，礼部负责理解':d.summary}</Text>
   <View style={{flexDirection:'row',justifyContent:'space-between'}}><Text style={{color:c.foregroundMuted,fontSize:10}}>{d.total?'已验收 '+d.verified+' / '+d.total+' 工单':'暂无登记工单'}</Text><Text style={{color:c.foregroundMuted,fontSize:10}}>{time(d.activityAt)}</Text></View>
  </Pressable>{isResource?<Pressable accessibilityRole="button" accessibilityLabel="查看礼部会话" onPress={()=>navigation?.openAgent({agentId:d.id,serverId:host.id})} style={{paddingHorizontal:11,paddingVertical:4}}><Text style={{color:c.foregroundMuted,fontSize:10}}>查看礼部会话 →</Text></Pressable>:null}</View>;
 };
 return <View style={{flex:1,backgroundColor:c.surface0}}>
  <View style={{padding:13,gap:7,borderBottomColor:c.border,borderBottomWidth:1}}><Text style={{color:c.foreground,fontSize:14,fontWeight:'600'}}>部门进度</Text><Text style={{color:c.foregroundMuted,fontSize:11}}>{data?.projectName??'正在连接团队…'}</Text><Text style={{color:stale?c.statusWarning:c.statusSuccess,fontSize:11}}>{error??(data?data.running+' 个执行中 · '+data.verified+'/'+data.total+' 工单已验收':'读取实时状态')}</Text><Text style={{color:c.foregroundMuted,fontSize:10}}>每 5 秒同步 · 北京时间 {time(data?.serverTime??null)}</Text></View>
  <ScrollView style={{flex:1}} contentContainerStyle={{padding:11,paddingBottom:24,gap:15}}>
   {data?groups.map(([key,title])=>{const items=data.departments.filter(d=>d.group===key);return items.length?<View key={key} style={{gap:8}}><Text style={{color:c.foregroundMuted,fontSize:10,fontWeight:'600'}}>{title}</Text>{items.map(card)}</View>:null;}):<Text style={{color:c.foregroundMuted,fontSize:12,padding:8}}>{error??'加载部门状态…'}</Text>}
   {data?<Text style={{color:c.foregroundMuted,fontSize:10,lineHeight:16}}>空闲不代表任务已完成。进展为员工最近输出摘录；工单数量依据任务板验收记录。</Text>:null}
  </ScrollView>
 </View>;
}
