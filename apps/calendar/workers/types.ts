export interface Env extends Cloudflare.Env {
	// TEAM_DOMAIN, POLICY_AUD, CALENDAR_USERS and the app URLs come from
	// wrangler.jsonc vars (typed via worker-configuration.d.ts).
}

/** Per-request variables set by the Access middleware and read by the API handlers. */
export type CalendarVariables = {
	/** The signed-in Access email, lowercased. */
	owner: string;
};

/** The signed-in person's own Durable Object: each person's data lives apart. */
export function calendarStub(env: Env, owner: string) {
	if (!owner) throw new Error("[400] Not signed in");
	return env.CALENDAR.get(env.CALENDAR.idFromName(`owner:${owner.toLowerCase()}`));
}
