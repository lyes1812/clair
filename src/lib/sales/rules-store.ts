import { getSettingMeta, setSetting } from "@/lib/settings";
import { parseSalesRules, SALES_RULES_KEY, type SalesRules } from "./revenue";

export const getSalesRules = (workspaceId: string) => getSettingMeta<SalesRules>(workspaceId, SALES_RULES_KEY, parseSalesRules);
export const saveSalesRules = (workspaceId: string, rules: SalesRules, actorUserId: string) => setSetting(workspaceId, SALES_RULES_KEY, rules, actorUserId);
