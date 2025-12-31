import {
	WorkflowEntrypoint,
	type WorkflowStep,
	type WorkflowEvent
} from "cloudflare:workers";
import type { Env, StandupParams } from "./types";

export class StandupWorkflow extends WorkflowEntrypoint<Env, StandupParams> {
	async run(event: WorkflowEvent<StandupParams>, step: WorkflowStep) {
		const teamId = event.payload?.teamId || "engineering-team";

		const result = await step.do("trigger-daily-standup", async () => {
			const id = this.env.ScrumAgent.idFromName(teamId);
			const stub = this.env.ScrumAgent.get(id);

			const response = await stub.fetch(
				new Request("http://internal/rpc/startDailyStandup", {
					method: "POST",
					headers: { "Content-Type": "application/json" }
				})
			);

			if (!response.ok) {
				throw new Error(`Failed to start standup: ${response.statusText}`);
			}

			return {
				triggered: true,
				teamId,
				timestamp: new Date().toISOString()
			};
		});

		console.log("Standup workflow completed:", result);
		return result;
	}
}
