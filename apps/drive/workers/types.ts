export interface Env extends Cloudflare.Env {
	// TEAM_DOMAIN, POLICY_AUD, PUBLIC_URL, DRIVE_USERS and DRIVE_PRIMARY_OWNER
	// come from wrangler.jsonc vars (typed via worker-configuration.d.ts).
}

/** Per-request variables set by the Access middleware and read by the API handlers. */
export type DriveVariables = {
	/** The signed-in Access email, lowercased; every REST handler scopes its Drive calls to it. */
	owner: string;
};

export function driveStub(env: Env) {
	return env.DRIVE.get(env.DRIVE.idFromName("drive"));
}
