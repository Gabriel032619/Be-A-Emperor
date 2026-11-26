const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
function field(label,input,hint){const wrap=el('label','config-field');wrap.append(el('span','',label),input);if(hint)wrap.append(el('small','',hint));return wrap;}
function input(label,type='text'){const e=el('input');e.type=type;e.setAttribute('aria-label',label);e.autocomplete='off';e.spellcheck=false;return e;}
function option(value,text){const e=el('option','',text);e.value=value;return e;}
export function startTeamConfig(){
 const root=el('section','view hidden');root.id='configView';document.getElementById('membersView').after(root);
 const header=el('div','config-heading'),intro=el('div');intro.append(el('h2','','团队配置'),el('p','','按员工设置模型、连接和上下文额度，可继承团队默认值。'));
 const refresh=el('button','config-button secondary','重新读取');header.append(intro,refresh);
 const message=el('div','config-message');message.setAttribute('role','status');
 const note=el('div','config-note','上下文策略用于下一次采样和工单边界；不会中断正在进行的任务。模型与连接的生效方式见下方说明。');
 const body=el('div','config-content');root.append(header,note,message,body);
 let data=null,role=null,loading=false;
 async function request(payload){const res=await fetch('/api/team-config',payload?{method:'POST',headers:{'Content-Type':'application/json','X-Team-Config':'1'},body:JSON.stringify(payload)}:{cache:'no-store'});const value=await res.json();if(!res.ok)throw Error(value.error||'配置请求失败');return value;}
 async function load(){if(loading)return;loading=true;refresh.disabled=true;message.textContent='正在读取实际配置…';try{data=await request();role=role??data.employees[0]?.role;render();message.textContent='已读取 Paseo 实时 profile。Key 不回显，留空保留原值。';message.className='config-message';}catch(e){message.textContent=e.message;message.className='config-message error';}finally{loading=false;refresh.disabled=false;}}
 async function save(payload,button){button.disabled=true;refresh.disabled=true;message.textContent='正在保存…';try{const result=await request({revision:data.revision,...payload});data=result.config;render();message.textContent=result.message;message.className='config-message success';}catch(e){message.textContent=e.message;message.className='config-message error';}finally{button.disabled=false;refresh.disabled=false;}}
 function contextForm(current){
  const defaults=!current,form=el('form','config-form config-context'),title=defaults?'团队默认上下文额度':current.name+' · 上下文额度';
  form.append(el('h3','',title),el('p','config-caption',defaults?'仅影响继承团队默认值的员工。单独配置的员工保留自己的额度。':'按工单控制工作上下文，单位为 token。数字包含系统提示、工具说明、任务材料和聊天历史。'));
  const mode=el('select');mode.setAttribute('aria-label','上下文策略来源');mode.append(option('inherit','继承团队默认值'),option('custom','单独配置此员工'));mode.value=current?.contextPolicy.mode??'inherit';
  if(!defaults)form.append(field('策略来源',mode));
  const values=defaults?data.contextDefaults:current.contextPolicy.effective,fields={},grid=el('div','config-context-grid');
  for(const [key,label,hint]of [['targetTokens','日常目标','压缩或续接后的目标占用。'],['warnTokens','预警线','户部报告，由吏部核对必要性。'],['compactTokens','压缩线','最近安全工单边界安排压缩。'],['maxTokens','接单上限','先完成在途操作并维护，再接普通新任务。']]){
   const entry=input((defaults?'团队默认':'员工')+label,'number');entry.min='1000';entry.max='2000000';entry.step='1';entry.required=true;entry.value=values[key];fields[key]=entry;grid.append(field(label+'（token）',entry,hint));
  }
  const update=()=>{for(const [k,e]of Object.entries(fields)){e.disabled=!defaults&&mode.value==='inherit';if(e.disabled)e.value=data.contextDefaults[k];}};mode.onchange=update;update();
  const saveButton=el('button','config-button secondary',defaults?'保存团队默认额度':'保存员工上下文策略');saveButton.type='submit';
  form.append(grid,el('p','config-caption','日常目标 ≤ 预警线 < 压缩线 ≤ 接单上限。接单上限是工单边界规则，不会强行截断当前回合，也不修改模型原生窗口；接近原生窗口容量仍会告警。'),saveButton);
  form.onsubmit=e=>{e.preventDefault();const next=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,Number(v.value)]));void save(defaults?{kind:'contextDefaults',values:next}:{kind:'context',role:current.role,mode:mode.value,...(mode.value==='custom'?{values:next}:{})},saveButton);};
  return form;
 }
 function backupForm(status,scope){
  const wrap=el('div','config-backup'),title=scope==='shared'?'共享备用 Key':'员工备用 Key';
  const enabled=el('select');enabled.setAttribute('aria-label',title+'自动切换');enabled.append(option('off','关闭'),option('on','主 Key 额度耗尽时自动切换'));enabled.value=status.backupEnabled?'on':'off';
  const key=input(title,'password');key.placeholder=status.backupKeyConfigured?'已配置，留空保留':'选填；使用上方同一 API URL';
  const action=el('select');action.setAttribute('aria-label',title+'操作');action.append(option('keep','保留 / 更新备用 Key'),option('remove','删除备用 Key'));
  action.onchange=()=>{key.disabled=action.value==='remove';if(key.disabled){key.value='';enabled.value='off';}};
  key.oninput=()=>{if(key.value.trim()){action.value='keep';enabled.value='on';}};
  const state=el('p','config-caption',!status.backupKeyConfigured?'尚未配置备用 Key':!status.backupEnabled?'自动切换已关闭':'当前使用：'+(status.activeKey==='backup'?'备用 Key':'主 Key')+(status.reason==='primary_quota_exhausted'?' · 主 Key 额度已耗尽':'')+(status.backupExhausted?' · 备用 Key 也已耗尽，请补充额度':'')+(status.switchedAt?' · 切换于 '+new Date(status.switchedAt).toLocaleString():''));
  wrap.append(el('h3','',title),field('自动切换',enabled),field(title,key,'与主 Key 使用相同 URL；不会更换模型或 harness。'),field('备用 Key 操作',action),state);
  if(status.activeKey==='backup'){const reset=el('button','config-button secondary','充值后切回主 Key');reset.type='button';reset.onclick=()=>void save({kind:'resetPrimary',role:scope},reset);wrap.append(reset);}
  return {node:wrap,value:()=>({enabled:enabled.value==='on',action:action.value==='remove'?'remove':key.value.trim()?'replace':'keep',apiKey:key.value||undefined})};
 }
 function channelAlerts(){
  const settings=data.alertSettings,section=el('details','config-shared');section.open=true;section.append(el('summary','','各渠道低余额提醒'),el('p','config-caption','每个渠道独立设置人民币提醒线，余额严格低于阈值才提醒。查询间隔仍为两分钟；订阅百分比或未知币种不会套用人民币规则。'));
  const origins=[...new Set([data.shared.baseUrl,...data.employees.filter(e=>e.connection?.mode==='custom').map(e=>e.connection.baseUrl)].map(url=>new URL(url).origin))];
  for(const origin of origins){const policy=settings.channels?.[origin]??{thresholdCny:settings.thresholdCny,enabled:true},form=el('form','config-form'),amount=input(origin+' 提醒线','number'),enabled=el('select');amount.value=policy.thresholdCny;amount.min='0.01';amount.max='1000000';amount.step='0.01';amount.required=true;enabled.setAttribute('aria-label',origin+' 余额提醒开关');enabled.append(option('on','启用该渠道提醒'),option('off','关闭该渠道提醒'));enabled.value=policy.enabled?'on':'off';const submit=el('button','config-button secondary','保存该渠道提醒线');submit.type='submit';form.append(el('h3','',new URL(origin).hostname),field('低于多少元提醒（CNY）',amount),field('提醒开关',enabled),submit);form.onsubmit=e=>{e.preventDefault();void save({kind:'channelAlert',channelOrigin:origin,thresholdCny:Number(amount.value),enabled:enabled.value==='on'},submit);};section.append(form);}
  if(!settings.enabled)section.append(el('p','config-caption','余额提醒总开关当前关闭；以上单渠道设置仍会保存。'));
  return section;
 }
 function render(){
  const picker=el('select');picker.setAttribute('aria-label','选择配置员工');for(const e of data.employees)picker.append(option(e.role,e.name+' · '+(e.harnessLabel??'不可用')));picker.value=role;picker.onchange=()=>{role=picker.value;render();};
  const current=data.employees.find(e=>e.role===role);const employee=el('form','config-form');employee.append(field('员工',picker));
  if(!current||current.unavailable){employee.append(el('p','','此员工 profile 暂不可用'));body.replaceChildren(employee,...(current?[contextForm(current)]:[]));return;}
  const provider=el('select');provider.setAttribute('aria-label','员工 harness');for(const p of current.providers)provider.append(option(p.id,p.label));provider.value=current.provider;provider.disabled=current.providers.length===1;
  const model=input('模型 ID');model.value=current.model;model.required=true;
  const auth=el('select');auth.setAttribute('aria-label','连接方式');
  const base=input('员工 API URL');base.value=current.connection.baseUrl||data.shared.baseUrl;
  const key=input('员工 API Key','password');key.placeholder=current.connection.keySource==='custom'?'已配置专用 Key，留空保留':'留空使用共享 Key';
  const keySource=el('select');keySource.setAttribute('aria-label','员工 Key 来源');keySource.append(option('keep','保留已有专用 Key（没有则继承共享）'),option('shared','继承共享 Key'),option('replace','填写新的专用 Key'));
  const connectionFields=el('div','config-connection');connectionFields.append(field('API URL',base),field('API Key 来源',keySource),field('API Key',key,'仅保存在本机，不进入岗位 prompt 或页面快照。'));
  const employeeBackup=backupForm(current.connection,role);connectionFields.append(employeeBackup.node);
  function updateAuth(){const codex=provider.value.includes('codex');const old=auth.value;auth.replaceChildren(...(codex?[option('account','GPT 账号 · Codex 已登录')]:[option('shared','继承共享网关'),option('custom','员工专用连接')]));auth.value=codex?'account':['shared','custom'].includes(old)?old:current.connection.mode==='custom'?'custom':'shared';connectionFields.hidden=auth.value!=='custom';}
  provider.onchange=()=>{updateAuth();message.textContent='已选择 harness，请填写该 harness 可用的模型 ID。保存后用于新会话。';};auth.onchange=()=>{connectionFields.hidden=auth.value!=='custom';};keySource.onchange=()=>{key.disabled=keySource.value==='shared';if(key.disabled)key.value='';key.placeholder=keySource.value==='replace'?'请填写新的专用 Key':current.connection.keySource==='custom'?'留空保留专用 Key':'留空继承共享 Key';};
  updateAuth();
  if(current.connectionNotice)employee.append(el('p','config-message error',current.connectionNotice));
  const submit=el('button','config-button','保存此员工');submit.type='submit';
  employee.append(field('Harness',provider,current.providers.length===1?'此岗位使用专用 harness，保留既有职能与工具边界。':'更换 harness 时会清除不兼容的旧推理与运行模式设置。'),field('模型 ID',model,'可填写具体版本；保存后也会同步到 Paseo 的对应 profile。'),field('连接方式',auth),connectionFields,submit);
  employee.onsubmit=e=>{e.preventDefault();if(keySource.value==='replace'&&auth.value==='custom'&&!key.value.trim()){message.textContent='请填写新的专用 Key，或选择保留/继承。';return;}void save({kind:'employee',role,provider:provider.value,model:model.value,connection:{mode:auth.value,baseUrl:base.value,keySource:keySource.value,apiKey:key.value||undefined,backup:employeeBackup.value()}},submit);};
  const shared=el('details','config-shared'),summary=el('summary','','共享网关 · 默认连接');shared.append(summary,el('p','','更改这里会影响所有继承共享连接的员工，以及现有共享网关额度监测。员工专用 Key 会保留。'));
  const sharedForm=el('form'),sharedUrl=input('共享 API URL'),sharedKey=input('共享 API Key','password');sharedUrl.value=data.shared.baseUrl;sharedUrl.required=true;sharedKey.placeholder=data.shared.keyConfigured?'已配置，留空保留':'填写共享 Key';const sharedBackup=backupForm(data.shared,'shared');const sharedSave=el('button','config-button secondary','保存共享网关');sharedSave.type='submit';sharedForm.append(field('共享 API URL',sharedUrl,'OpenAI 兼容地址通常以 /v1 结尾；Claude Code 会使用对应服务根地址。'),field('共享 API Key',sharedKey),sharedBackup.node,sharedSave);sharedForm.onsubmit=e=>{e.preventDefault();void save({kind:'shared',baseUrl:sharedUrl.value,apiKey:sharedKey.value||undefined,backup:sharedBackup.value()},sharedSave);};shared.append(sharedForm);
  shared.open=true;shared.append(el('p','config-caption','仅明确的余额或额度耗尽会切换，单次请求最多重试一次；限流、超时和流式输出中断不会切换。备用 Key 也耗尽则报错，不反复轮换。切换后保持使用备用 Key，充值后可手动切回主 Key。'));
  const help=el('details','config-shared');help.append(el('summary','','现有会话如何应用配置'),el('p','','模型和 harness：保存后用于新建员工，已有会话不自动切换。Claude、ZCode 和 DeepSeek 的 URL/Key：在员工空闲后重新加载该员工。Kimi：为保留旧会话的连接，保存会生成新的连接模型条目；请选择该条目或新建会话。已接入备用 Key 转发的会话，在下一次 API 请求自动切换；首次启用备用 Key 的已有会话仍需在工单边界重新加载，Kimi 需选择新的连接条目。员工专用连接的备用 Key 单独设置，不继承共享备用 Key。Codex 始终使用现有 GPT 账号。'));
  const list=el('section','config-roster');list.append(el('h3','','员工配置一览'));for(const e of data.employees){const b=el('button','config-roster-row'+(e.role===role?' selected':''));b.append(el('strong','',e.name),el('span','',e.harnessLabel),el('small','',e.model),el('small','',e.contextPolicy?(e.contextPolicy.mode==='inherit'?'继承默认':'单独配置')+' · 目标 '+e.contextPolicy.effective.targetTokens.toLocaleString()+' / 压缩 '+e.contextPolicy.effective.compactTokens.toLocaleString()+' / 接单上限 '+e.contextPolicy.effective.maxTokens.toLocaleString():''));b.onclick=()=>{role=e.role;render();root.scrollTop=0;};list.append(b);}
  const contextDefaults=el('details','config-shared');contextDefaults.append(el('summary','','团队默认上下文额度'),contextForm(null));
  body.replaceChildren(employee,contextForm(current),contextDefaults,shared,channelAlerts(),help,list);
 }
 refresh.onclick=()=>void load();document.addEventListener('click',e=>{if(e.target.closest('[data-view]')?.dataset.view==='config'&&!data)void load();});
}
