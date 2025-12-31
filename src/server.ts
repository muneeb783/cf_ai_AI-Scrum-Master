import { routeAgentRequest } from "agents";
import type { Env } from "./types";

// Export classes for Cloudflare
export { ScrumAgent } from "./agent";
export { StandupWorkflow } from "./workflow";

/**
 * Worker entry point that routes incoming requests
 */
export default {
	/**
	 * Handle HTTP requests and WebSocket upgrades
	 */
	async fetch(
		request: Request,
		env: Env,
		_ctx: ExecutionContext
	): Promise<Response> {
		const url = new URL(request.url);

		// Manual trigger endpoint for testing (bypasses CRON)
		if (url.pathname === "/api/trigger-standup" && request.method === "POST") {
			const teamId = url.searchParams.get("team") || "engineering-team";

			try {
				// Create a new workflow instance
				const instance = await env.STANDUP_WORKFLOW.create({
					id: `standup-manual-${Date.now()}`,
					params: { teamId }
				});

				return Response.json({
					success: true,
					workflowId: instance.id,
					teamId
				});
			} catch (error) {
				console.error("Failed to trigger standup:", error);
				return Response.json(
					{ success: false, error: String(error) },
					{ status: 500 }
				);
			}
		}

		// Direct trigger to agent (for testing without workflow)
		if (url.pathname === "/api/direct-trigger" && request.method === "POST") {
			const teamId = url.searchParams.get("team") || "engineering-team";

			try {
				const id = env.ScrumAgent.idFromName(teamId);
				const stub = env.ScrumAgent.get(id);
				const response = await stub.fetch(
					new Request("http://internal/trigger", {
						method: "POST"
					})
				);
				const result = await response.json();
				return Response.json(result);
			} catch (error) {
				console.error("Failed to trigger standup:", error);
				return Response.json(
					{ success: false, error: String(error) },
					{ status: 500 }
				);
			}
		}

		// Route the request to our agent or return static assets
		const agentResponse = await routeAgentRequest(request, env);
		if (agentResponse) {
			return agentResponse;
		}

		// Return 404 for unhandled routes (static assets handled by Cloudflare)
		return new Response("Not found", { status: 404 });
	},

	/**
	 * Handle CRON triggers
	 * Runs at 9 AM Eastern (14:00 UTC) Monday-Friday
	 */
	async scheduled(
		_controller: ScheduledController,
		env: Env,
		_ctx: ExecutionContext
	): Promise<void> {
		console.log("CRON triggered at:", new Date().toISOString());

		try {
			// Create a new workflow instance
			const instance = await env.STANDUP_WORKFLOW.create({
				id: `standup-${Date.now()}`,
				params: { teamId: "engineering-team" }
			});

			console.log("Workflow instance created:", instance.id);
		} catch (error) {
			console.error("Failed to create workflow:", error);
		}
	}
} satisfies ExportedHandler<Env>;
