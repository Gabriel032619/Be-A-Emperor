import test from 'node:test';import assert from 'node:assert/strict';
import {layoutNodes,structuralGroups,messageRoute,NODE_W,NODE_H} from './public/topology.js';
const roles=['lead','coordinator','resources','sentinel','treasury','historian','review_codex','review_claude','engineer','code','research','ideas','visual','writer','brick'];
const nodes=roles.map(role=>({id:role,role}));
const edges=roles.filter(x=>x!=='lead').map(to=>({id:to,from:['engineer','code','research','ideas','visual','writer','brick'].includes(to)?'coordinator':'lead',to}));
function intersects(a,b,c){const l=c[0]-NODE_W/2,r=c[0]+NODE_W/2,t=c[1]-NODE_H/2,d=c[1]+NODE_H/2;return a[0]===b[0]?a[0]>l&&a[0]<r&&Math.max(a[1],b[1])>t&&Math.min(a[1],b[1])<d:a[1]===b[1]&&a[1]>t&&a[1]<d&&Math.max(a[0],b[0])>l&&Math.min(a[0],b[0])<r;}
function clear(points,positions){for(let i=1;i<points.length;i++)for(const [id,c]of positions)assert.ok(!intersects(points[i-1],points[i],c),'route crosses '+id+': '+JSON.stringify(points));}
test('treasury is a spaced direct observer, with no overlapping employee cards',()=>{const {positions}=layoutNodes(nodes);assert.deepEqual(positions.get('treasury'),[180,350]);for(const [a,p]of positions)for(const [b,q]of positions)if(a!==b)assert.ok(Math.abs(p[0]-q[0])>=NODE_W||Math.abs(p[1]-q[1])>=NODE_H);});
test('all structural arrows and all employee message paths avoid every card',()=>{const {positions}=layoutNodes(nodes),routes=new Map();for(const g of structuralGroups(edges,positions)){for(const p of g.trunks)clear(p,positions);for(const r of g.routes){clear(r.points,positions);routes.set(r.edge.from+'>'+r.edge.to,r.points);}}for(const from of roles)for(const to of roles)if(from!==to)clear(messageRoute(from,to,positions,routes),positions);});
test('compact topology fits all 15 roles without overlaps or arrows crossing cards',()=>{
 const options={compact:true}, {positions,width,height}=layoutNodes(nodes,options),routes=new Map();
 for(const [a,p]of positions){assert.ok(p[0]-NODE_W/2>=0&&p[0]+NODE_W/2<=width&&p[1]+NODE_H/2<=height);for(const [b,q]of positions)if(a!==b)assert.ok(Math.abs(p[0]-q[0])>=NODE_W||Math.abs(p[1]-q[1])>=NODE_H);}
 for(const g of structuralGroups(edges,positions,options)){for(const p of g.trunks)clear(p,positions);for(const r of g.routes){clear(r.points,positions);routes.set(r.edge.from+'>'+r.edge.to,r.points);}}
 for(const from of roles)for(const to of roles)if(from!==to)clear(messageRoute(from,to,positions,routes,options),positions);
});
