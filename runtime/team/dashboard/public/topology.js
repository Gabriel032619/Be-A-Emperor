export const NODE_W=184,NODE_H=116,GAP=12,WORKER_Y=835;
export const routePath=points=>points.map((p,i)=>(i?'L':'M')+p.join(',')).join(' ');
export function layoutNodes(nodes,{compact=false}={}){
 const fixed=compact?{lead:[360,150],coordinator:[360,430],sentinel:[120,150],treasury:[120,290],historian:[120,430],resources:[600,290],review_codex:[600,150],review_claude:[600,430]}:{lead:[700,200],coordinator:[700,430],sentinel:[180,180],treasury:[180,350],historian:[180,520],resources:[1220,350],review_codex:[1220,180],review_claude:[1220,520]};
 ['engineer','code','research','ideas','visual','writer','brick'].forEach((r,i)=>fixed[r]=compact?[i===6?360:120+(i%3)*240,655+Math.floor(i/3)*160]:[130+i*190,WORKER_Y]);
 const active=nodes.filter(n=>n.group!=='replaced'),replaced=nodes.filter(n=>n.group==='replaced');
 let extra=0;const positions=new Map(active.map(n=>{const i=extra;const at=fixed[n.role]??(compact?[120+(extra++%3)*240,1135+Math.floor(i/3)*160]:[130+(extra++%7)*190,1020+Math.floor(i/7)*170]);return [n.id,at];}));
 const executionBottom=Math.max(compact?900:960,...[...positions.values()].map(p=>p[1]+85));
 const replacementZone=replaced.length?{x:compact?24:30,y:executionBottom,w:compact?678:1340,h:100+Math.ceil(replaced.length/(compact?3:7))*160,title:'被替代区',sub:'保留原会话与交接记录 · 不参与当前派工',tone:'replaced'}:null;
 replaced.forEach((n,i)=>positions.set(n.id,compact?[120+(i%3)*240,executionBottom+130+Math.floor(i/3)*160]:[130+(i%7)*190,executionBottom+130+Math.floor(i/7)*160]));
 return {positions,compact,width:compact?720:1400,executionBottom,replacementZone,height:replacementZone?replacementZone.y+replacementZone.h+20:executionBottom};
}
export function structuralGroups(edges,positions,{compact=false}={}){
 const groups=new Map();
 for(const edge of edges){const a=positions.get(edge.from),b=positions.get(edge.to);if(!a||!b)continue;
  const direction=b[1]>=(compact?600:700)||Math.abs(a[0]-b[0])<160?'down':b[0]<a[0]?'left':'right';
  const key=edge.from+':'+direction;if(!groups.has(key))groups.set(key,{from:edge.from,direction,items:[]});groups.get(key).items.push(edge);
 }
 return [...groups.values()].map(g=>{
  const a=positions.get(g.from),targets=g.items.map(e=>positions.get(e.to));
  const tone=g.direction==='left'?'observe':g.direction==='right'?'review':targets.some(p=>p[1]>=(compact?600:700))?'execution':'decision';
  let start,bus,trunks,routes;
  if(compact&&tone==='execution'){
   start=[a[0],a[1]+NODE_H/2+GAP];bus=560;
   const rows=[...new Set(targets.map(p=>p[1]))].sort((a,b)=>a-b),rowBus=y=>y===rows[0]?bus:y-85;
   trunks=[[start,[a[0],bus]],[[12,bus],[a[0],bus]],[[12,bus],[12,rowBus(rows.at(-1))]],...rows.map(y=>[[12,rowBus(y)],[Math.max(...targets.filter(p=>p[1]===y).map(p=>p[0])),rowBus(y)]])];
   routes=g.items.map(edge=>{const b=positions.get(edge.to),end=[b[0],b[1]-NODE_H/2-GAP],y=rowBus(b[1]);return {edge,points:[start,[a[0],bus],[12,bus],[12,y],[b[0],y],end],branch:[[b[0],y],end]};});
  }else if(g.direction==='down'){
   start=[a[0],a[1]+NODE_H/2+GAP];const endY=Math.min(...targets.map(p=>p[1]-NODE_H/2-GAP));bus=endY>=750?745:(start[1]+endY)/2;
   trunks=[[start,[a[0],bus]],[[Math.min(a[0],...targets.map(p=>p[0])),bus],[Math.max(a[0],...targets.map(p=>p[0])),bus]]];
   routes=g.items.map(edge=>{const b=positions.get(edge.to),end=[b[0],b[1]-NODE_H/2-GAP];return {edge,points:[start,[a[0],bus],[b[0],bus],end],branch:[[b[0],bus],end]};});
  }else{
   const sign=g.direction==='left'?-1:1;start=[a[0]+sign*(NODE_W/2+GAP),a[1]];const targetX=targets[0][0]-sign*(NODE_W/2+GAP);bus=(start[0]+targetX)/2;
   trunks=[[start,[bus,a[1]]],[[bus,Math.min(a[1],...targets.map(p=>p[1]))],[bus,Math.max(a[1],...targets.map(p=>p[1]))]]];
   routes=g.items.map(edge=>{const b=positions.get(edge.to),end=[b[0]-sign*(NODE_W/2+GAP),b[1]];return {edge,points:[start,[bus,a[1]],[bus,b[1]],end],branch:[[bus,b[1]],end]};});
  }
  return {...g,tone,trunks,routes};
 });
}
export function messageRoute(from,to,positions,structureRoutes,{compact=false}={}){
 const direct=structureRoutes.get(from+'>'+to),reverse=structureRoutes.get(to+'>'+from);
 if(direct||reverse)return direct??[...reverse].reverse();
 const a=positions.get(from),b=positions.get(to);if(!a||!b)return [];
 if(compact){
  // Each worker row connects through the margin and the clear gap above its cards.
  const endpoint=p=>p[1]>=600?[[p[0],p[1]-70],[p[0],p[1]===655?560:p[1]-85],[12,p[1]===655?560:p[1]-85],[12,520]]:p[0]<240?[[p[0]+104,p[1]],[240,p[1]],[240,520]]:p[0]>480?[[p[0]-104,p[1]],[480,p[1]],[480,520]]:[[p[0]+104,p[1]],[480,p[1]],[480,520]];
  return [...endpoint(a),...endpoint(b).reverse()];
 }
 if(a[1]>=960||b[1]>=960){
  const endpoint=p=>p[1]>=960?[[p[0],p[1]-70],[p[0],p[1]-85],[12,p[1]-85],[12,650]]:p[1]>=700?[[p[0],p[1]-70],[p[0],745],[12,745],[12,650]]:p[0]<400?[[p[0]+104,p[1]],[365,p[1]],[365,650],[12,650]]:p[0]>1000?[[p[0]-104,p[1]],[1035,p[1]],[1035,650],[12,650]]:[[p[0]-104,p[1]],[490,p[1]],[490,650],[12,650]];
  return [...endpoint(a),...endpoint(b).reverse()];
 }
 if(a[1]>=700&&b[1]>=700)return [[a[0],a[1]-70],[a[0],745],[b[0],745],[b[0],b[1]-70]];
 // Every lateral message enters the clear corridor below the management zones.
 const endpoint=p=>p[1]>=700?[[p[0],p[1]-70],[p[0],650]]:p[0]<400?[[p[0]+104,p[1]],[365,p[1]],[365,650]]:p[0]>1000?[[p[0]-104,p[1]],[1035,p[1]],[1035,650]]:[[p[0]-104,p[1]],[490,p[1]],[490,650]];
 return [...endpoint(a),...endpoint(b).reverse()];
}
