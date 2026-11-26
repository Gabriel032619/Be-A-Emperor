import type { PluginClientContext } from "@getpaseo/plugin/client";
import { contribute } from "./client/commands.ts";
export default function entry(client: PluginClientContext) { return contribute(client); }
