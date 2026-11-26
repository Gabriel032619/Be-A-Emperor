import type { PluginServerContext } from "@getpaseo/plugin/server";
import { contribute } from "./server/runtime.ts";
export default function entry(server: PluginServerContext) { return contribute(server); }
