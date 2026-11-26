import {defineRpc} from '@getpaseo/plugin';
import {z} from 'zod';
export const viewBinding=z.object({runId:z.string(),projectId:z.string(),sourceWorkspaceId:z.string(),dashboardWorkspaceId:z.string(),leadAgentId:z.string(),url:z.string(),autoOpen:z.boolean(),createdAt:z.string()});
export type Binding=z.infer<typeof viewBinding>;
export const targets=defineRpc({name:'team.progress.targets',input:z.object({}),output:z.object({workspaceIds:z.array(z.string()),bindings:z.array(viewBinding)})});
export const department=z.object({id:z.string(),role:z.string(),label:z.string(),group:z.string(),status:z.string(),summary:z.string(),activityAt:z.string().nullable(),currentTask:z.string().nullable(),verified:z.number(),total:z.number(),resourceFile:z.string().optional()});
export const progress=defineRpc({name:'team.progress.snapshot',input:z.object({workspaceId:z.string()}),output:z.object({projectName:z.string(),sourceWorkspaceId:z.string(),dashboardWorkspaceId:z.string(),serverTime:z.string(),connected:z.boolean(),running:z.number(),verified:z.number(),total:z.number(),departments:z.array(department)})});
export type Department=z.infer<typeof department>;
export type Progress=z.infer<typeof progress.output>;
