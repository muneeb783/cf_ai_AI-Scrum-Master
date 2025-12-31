/* eslint-disable */
// Environment type definitions for Async Scrum Master

import type { Workflow } from "cloudflare:workers";
import type { ScrumAgent } from "./src/agent";
import type { StandupWorkflow } from "./src/workflow";

declare namespace Cloudflare {
	interface GlobalProps {
		mainModule: typeof import("./src/server");
		durableNamespaces: "ScrumAgent";
	}
	interface Env {
		ScrumAgent: DurableObjectNamespace<ScrumAgent>;
		AI: Ai;
		STANDUP_WORKFLOW: Workflow<StandupWorkflow>;
	}
}

interface Env extends Cloudflare.Env {}
