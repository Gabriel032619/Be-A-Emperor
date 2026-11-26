import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {readSettings} from './settings.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
export class Observer{
 constructor(binding){this.binding=binding;}
 async refresh(){const h=JSON.parse(fs.readFileSync(path.join(root,'HEALTH.json'),'utf8'));return {observedAt:h.at,monitorRunning:h.status==='running'&&Date.now()-Date.parse(h.at)<45000,runId:this.binding.runId,...readSettings(root),intervalSeconds:120,quota:h.quota,channels:h.channels??[],usage:h.usage?{at:h.usage.at,enabled:h.usage.enabled,recipient:h.usage.recipient,run:h.usage.runs?.find(r=>r.runId===this.binding.runId),reports:h.usage.reports?.filter(r=>r.runId===this.binding.runId).slice(-3),coverage:h.usage.coverage}:null,alerts:h.alerts?.filter(a=>a.runId===this.binding.runId).slice(-3)};}
 async close(){}
}
