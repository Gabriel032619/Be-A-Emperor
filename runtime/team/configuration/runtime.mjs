// Launch-only connection overlay. Never returns credentials through the dashboard API.
export function withTeamConnection(shared,harness,env=process.env){
 if(!env.PASEO_TEAM_ROLE||env.PASEO_TEAM_HARNESS!==harness)return shared;
 if(!env.PASEO_TEAM_API_URL||!env.PASEO_TEAM_API_KEY)throw Error('团队员工连接尚未配置');
 const models=[...new Set([env.PASEO_TEAM_MODEL,env.PASEO_TEAM_CONFIGURED_MODEL,...(shared.models?.[harness]??[])].filter(Boolean))];
 return {...shared,apiBaseUrl:env.PASEO_TEAM_API_URL,apiKey:env.PASEO_TEAM_API_KEY,models:{...shared.models,[harness]:models}};
}
