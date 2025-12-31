import { Agent, type Connection, type ConnectionContext } from "agents";
import type {
	Env,
	ScrumAgentState,
	StandupUpdate,
	ExtractedUpdate,
	ClientMessage,
	ServerMessage,
	FollowUp
} from "./types";
import { TEAM_MEMBERS } from "./types";

// AI Model to use
const AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

/**
 * ScrumAgent - Durable Object that manages async standup meetings
 *
 * Features:
 * - SQLite storage for update history
 * - Llama 3.3 for contextual questions and summaries
 * - WebSocket for real-time chat
 * - RPC methods callable from Workflow
 */
export class ScrumAgent extends Agent<Env, ScrumAgentState> {
	// Initial state for new instances
	initialState: ScrumAgentState = {
		currentDate: null,
		pendingUsers: [],
		completedUsers: [],
		standupInProgress: false
	};

	/**
	 * Called when the agent starts or wakes from hibernation
	 * Initialize the SQLite schema
	 */
	async onStart(): Promise<void> {
		// Create the updates table if it doesn't exist
		this.sql`
      CREATE TABLE IF NOT EXISTS updates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL,
        status_text TEXT NOT NULL,
        blocker TEXT,
        date TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `;

		// Create index for efficient queries by username and date
		this.sql`
      CREATE INDEX IF NOT EXISTS idx_updates_username_date
      ON updates(username, date DESC)
    `;

		// Create follow_ups table for tracking questions to ask in future standups
		this.sql`
      CREATE TABLE IF NOT EXISTS follow_ups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        target_username TEXT,
        question TEXT NOT NULL,
        asked_by TEXT NOT NULL,
        ticket_reference TEXT,
        created_date TEXT NOT NULL,
        addressed BOOLEAN DEFAULT FALSE
      )
    `;

		// Create index for pending follow-ups
		this.sql`
      CREATE INDEX IF NOT EXISTS idx_follow_ups_pending
      ON follow_ups(addressed, target_username)
    `;
	}

	/**
	 * RPC method: Start the daily standup
	 * Called by the Workflow via HTTP request
	 */
	async startDailyStandup(): Promise<{ success: boolean; date: string }> {
		const today = new Date().toISOString().split("T")[0];

		// Check if standup already in progress
		if (this.state.standupInProgress && this.state.currentDate === today) {
			return { success: false, date: today };
		}

		// Update state
		this.setState({
			currentDate: today,
			pendingUsers: [...TEAM_MEMBERS],
			completedUsers: [],
			standupInProgress: true
		});

		// Generate and broadcast questions for each user
		for (const username of TEAM_MEMBERS) {
			const question = await this.generateContextualQuestion(username);
			const previousBlocker = await this.getLastBlocker(username);

			const message: ServerMessage = {
				type: "standup_question",
				username,
				question,
				previousBlocker
			};

			// Broadcast to all connected clients
			this.broadcast(JSON.stringify(message));
		}

		return { success: true, date: today };
	}

	/**
	 * Get the user's most recent blocker (if any)
	 */
	private async getLastBlocker(
		username: string
	): Promise<string | undefined> {
		const results = this.sql<StandupUpdate>`
      SELECT blocker FROM updates
      WHERE username = ${username} AND blocker IS NOT NULL
      ORDER BY date DESC, created_at DESC
      LIMIT 1
    `;

		return results[0]?.blocker ?? undefined;
	}

	/**
	 * Get user's recent updates for context
	 */
	private async getRecentUpdates(username: string): Promise<StandupUpdate[]> {
		return this.sql<StandupUpdate>`
      SELECT * FROM updates
      WHERE username = ${username}
      ORDER BY date DESC, created_at DESC
      LIMIT 5
    `;
	}

	/**
	 * Get pending follow-ups for a specific user
	 */
	private getPendingFollowUps(username: string): FollowUp[] {
		return this.sql<FollowUp>`
      SELECT * FROM follow_ups
      WHERE (target_username = ${username} OR target_username IS NULL)
        AND addressed = FALSE
      ORDER BY created_date DESC
    `;
	}

	/**
	 * Mark follow-ups as addressed
	 */
	private markFollowUpsAddressed(username: string): void {
		this.sql`
      UPDATE follow_ups
      SET addressed = TRUE
      WHERE (target_username = ${username} OR target_username IS NULL)
        AND addressed = FALSE
    `;
	}

	/**
	 * Generate a contextual standup question using Llama 3.3
	 */
	private async generateContextualQuestion(username: string): Promise<string> {
		const recentUpdates = await this.getRecentUpdates(username);
		const lastBlocker = await this.getLastBlocker(username);
		const pendingFollowUps = this.getPendingFollowUps(username);

		let context = "";
		if (recentUpdates.length > 0) {
			context = `Recent updates:\n${recentUpdates
				.map(
					(u) =>
						`- ${u.date}: ${u.status_text}${u.blocker ? ` (Blocker: ${u.blocker})` : ""}`
				)
				.join("\n")}`;
		}

		// Add pending follow-ups to the context
		let followUpContext = "";
		if (pendingFollowUps.length > 0) {
			followUpContext = `\n\nTeam members have asked about:\n${pendingFollowUps
				.map((f) => `- ${f.asked_by} asked: "${f.question}"`)
				.join("\n")}`;
		}

		const prompt = lastBlocker
			? `You are an async scrum master. ${username} previously reported this blocker: "${lastBlocker}".
         ${context}${followUpContext}
         Generate a brief, friendly standup question asking about their progress and if the blocker is resolved.
         ${pendingFollowUps.length > 0 ? "Also ask about the follow-up questions from team members." : ""}
         Keep it under 3 sentences. Don't use any formatting, just plain text.`
			: `You are an async scrum master. Generate a brief, friendly standup question for ${username} asking:
         1. What they accomplished yesterday
         2. What they're working on today
         3. Any blockers
         ${context}${followUpContext}
         ${pendingFollowUps.length > 0 ? "Also include the follow-up questions from team members." : ""}
         Keep it conversational and under 4 sentences. Don't use any formatting, just plain text.`;

		try {
			const response = await this.env.AI.run(AI_MODEL, {
				messages: [
					{ role: "system", content: "You are a friendly async scrum master." },
					{ role: "user", content: prompt }
				],
				max_tokens: 200
			});

			// Mark follow-ups as addressed since we included them in the question
			if (pendingFollowUps.length > 0) {
				this.markFollowUpsAddressed(username);
			}

			return (
				(response as { response?: string }).response ||
				`Hey ${username}! What's your update for today?`
			);
		} catch (error) {
			console.error("AI error generating question:", error);
			return `Hey ${username}! What's your update for today? Any blockers?`;
		}
	}

	/**
	 * Handle incoming WebSocket messages
	 */
	async onMessage(
		connection: Connection,
		message: string | ArrayBuffer
	): Promise<void> {
		if (typeof message !== "string") return;

		try {
			const data = JSON.parse(message) as ClientMessage;

			switch (data.type) {
				case "user_update":
					await this.processUserUpdate(data.username, data.message);
					break;

				case "question":
					await this.answerQuestion(data.username, data.question);
					break;

				case "add_follow_up":
					await this.addFollowUp(
						data.username,
						data.targetUsername,
						data.question
					);
					break;

				default:
					console.warn("Unknown message type:", data);
			}
		} catch (error) {
			console.error("Error processing message:", error);
			connection.send(
				JSON.stringify({
					type: "error",
					message: "Failed to process message"
				} satisfies ServerMessage)
			);
		}
	}

	/**
	 * Answer a question about team updates using AI
	 */
	private async answerQuestion(
		askedBy: string,
		question: string
	): Promise<void> {
		const today = new Date().toISOString().split("T")[0];

		// Get today's updates
		const todayUpdates = this.sql<StandupUpdate>`
      SELECT * FROM updates WHERE date = ${today}
    `;

		// Get recent updates (last 7 days) for more context
		const recentUpdates = this.sql<StandupUpdate>`
      SELECT * FROM updates
      WHERE date >= date(${today}, '-7 days')
      ORDER BY date DESC, created_at DESC
      LIMIT 20
    `;

		// Build context for the AI
		let context = "";
		if (todayUpdates.length > 0) {
			context += `Today's updates (${today}):\n${todayUpdates
				.map(
					(u) =>
						`- ${u.username}: ${u.status_text}${u.blocker ? ` [BLOCKER: ${u.blocker}]` : ""}`
				)
				.join("\n")}\n\n`;
		} else {
			context += "No updates have been submitted today yet.\n\n";
		}

		if (recentUpdates.length > todayUpdates.length) {
			context += `Recent updates from past days:\n${recentUpdates
				.filter((u) => u.date !== today)
				.map(
					(u) =>
						`- ${u.date} - ${u.username}: ${u.status_text}${u.blocker ? ` [BLOCKER: ${u.blocker}]` : ""}`
				)
				.join("\n")}`;
		}

		const prompt = `You are an async scrum master assistant. A team member (${askedBy}) is asking a question about the team's progress.

Question: "${question}"

${context}

Answer the question based on the available information. If the information isn't available in the updates, say so and offer to add it as a follow-up question for the next standup.

Keep your response concise (2-4 sentences). If you suggest adding a follow-up, phrase it as: "Would you like me to ask about this in the next standup?"`;

		try {
			const response = await this.env.AI.run(AI_MODEL, {
				messages: [
					{
						role: "system",
						content:
							"You are a helpful scrum master assistant that answers questions about team progress based on standup updates."
					},
					{ role: "user", content: prompt }
				],
				max_tokens: 300
			});

			const answer =
				(response as { response?: string }).response ||
				"I couldn't generate a response. Please try again.";

			this.broadcast(
				JSON.stringify({
					type: "ai_response",
					question,
					answer,
					askedBy,
					followUpNoted: false
				} satisfies ServerMessage)
			);
		} catch (error) {
			console.error("AI error answering question:", error);
			this.broadcast(
				JSON.stringify({
					type: "error",
					message: "Failed to process your question. Please try again."
				} satisfies ServerMessage)
			);
		}
	}

	/**
	 * Add a follow-up question for the next standup
	 */
	private async addFollowUp(
		askedBy: string,
		targetUsername: string | null,
		question: string
	): Promise<void> {
		const today = new Date().toISOString().split("T")[0];

		// Extract any ticket references (e.g., JIRA-123, #456)
		const ticketMatch = question.match(
			/([A-Z]+-\d+|#\d+)/i
		);
		const ticketReference = ticketMatch ? ticketMatch[1] : null;

		// Insert the follow-up
		this.sql`
      INSERT INTO follow_ups (target_username, question, asked_by, ticket_reference, created_date)
      VALUES (${targetUsername}, ${question}, ${askedBy}, ${ticketReference}, ${today})
    `;

		const targetText = targetUsername
			? `${targetUsername}`
			: "the team";

		this.broadcast(
			JSON.stringify({
				type: "follow_up_noted",
				targetUsername,
				question,
				message: `Got it! I'll ask ${targetText} about this in the next standup.`
			} satisfies ServerMessage)
		);
	}

	/**
	 * Process and store user update
	 */
	private async processUserUpdate(
		username: string,
		message: string
	): Promise<void> {
		if (!this.state.standupInProgress) {
			this.broadcast(
				JSON.stringify({
					type: "error",
					message: "No standup currently in progress"
				} satisfies ServerMessage)
			);
			return;
		}

		// Check if user already submitted
		if (this.state.completedUsers.includes(username)) {
			this.broadcast(
				JSON.stringify({
					type: "error",
					message: `${username} has already submitted an update today`
				} satisfies ServerMessage)
			);
			return;
		}

		// Extract status and blocker using Llama 3.3
		const extracted = await this.extractUpdateFromMessage(message);
		const today =
			this.state.currentDate || new Date().toISOString().split("T")[0];

		// Store in SQLite
		this.sql`
      INSERT INTO updates (username, status_text, blocker, date)
      VALUES (${username}, ${extracted.status}, ${extracted.blocker}, ${today})
    `;

		// Update state
		const newPending = this.state.pendingUsers.filter((u) => u !== username);
		const newCompleted = [...this.state.completedUsers, username];

		this.setState({
			...this.state,
			pendingUsers: newPending,
			completedUsers: newCompleted
		});

		// Broadcast confirmation
		this.broadcast(
			JSON.stringify({
				type: "update_received",
				username,
				status: extracted.status,
				hasBlocker: !!extracted.blocker
			} satisfies ServerMessage)
		);

		// Check if all users have submitted
		if (newPending.length === 0) {
			await this.generateAndBroadcastSummary();
		}
	}

	/**
	 * Extract status and blocker from natural language using Llama 3.3
	 */
	private async extractUpdateFromMessage(
		message: string
	): Promise<ExtractedUpdate> {
		const prompt = `Extract the status update and any blockers from this standup message.

Message: "${message}"

Respond ONLY with valid JSON in this exact format, no other text:
{"status": "brief summary of what they're working on", "blocker": "any blocker mentioned, or null if none"}`;

		try {
			const response = await this.env.AI.run(AI_MODEL, {
				messages: [
					{
						role: "system",
						content:
							"You extract standup information and respond ONLY with valid JSON. No markdown, no explanation, just the JSON object."
					},
					{ role: "user", content: prompt }
				],
				max_tokens: 200
			});

			const responseText = (response as { response?: string }).response || "{}";
			// Try to extract JSON from the response
			const jsonMatch = responseText.match(/\{[\s\S]*\}/);
			if (jsonMatch) {
				const parsed = JSON.parse(jsonMatch[0]);
				return {
					status: parsed.status || message,
					blocker: parsed.blocker || null
				};
			}
			return { status: message, blocker: null };
		} catch (error) {
			console.error("AI extraction error:", error);
			// Fallback if parsing fails
			return {
				status: message,
				blocker: null
			};
		}
	}

	/**
	 * Generate summary when all updates received
	 */
	private async generateAndBroadcastSummary(): Promise<void> {
		const today = this.state.currentDate!;

		const todayUpdates = this.sql<StandupUpdate>`
      SELECT * FROM updates WHERE date = ${today}
    `;

		const updatesText = todayUpdates
			.map(
				(u) =>
					`${u.username}: ${u.status_text}${u.blocker ? ` [BLOCKER: ${u.blocker}]` : ""}`
			)
			.join("\n");

		try {
			const response = await this.env.AI.run(AI_MODEL, {
				messages: [
					{
						role: "system",
						content:
							"You are a scrum master generating concise standup summaries for management. Be brief and highlight blockers."
					},
					{
						role: "user",
						content: `Generate a brief team standup summary for ${today}:\n\n${updatesText}\n\nHighlight any blockers that need attention. Keep it to 2-3 sentences.`
					}
				],
				max_tokens: 300
			});

			const summary =
				(response as { response?: string }).response ||
				"Summary generation failed";

			this.broadcast(
				JSON.stringify({
					type: "standup_summary",
					date: today,
					summary,
					updates: todayUpdates
				} satisfies ServerMessage)
			);
		} catch (error) {
			console.error("AI summary error:", error);
			this.broadcast(
				JSON.stringify({
					type: "standup_summary",
					date: today,
					summary: `Team standup complete. ${todayUpdates.length} updates received.`,
					updates: todayUpdates
				} satisfies ServerMessage)
			);
		}

		// Reset state
		this.setState({
			currentDate: null,
			pendingUsers: [],
			completedUsers: [],
			standupInProgress: false
		});
	}

	/**
	 * Handle new WebSocket connections
	 */
	async onConnect(
		connection: Connection,
		_ctx: ConnectionContext
	): Promise<void> {
		console.log(`Client connected: ${connection.id}`);

		// Send current state to newly connected client
		connection.send(
			JSON.stringify({
				type: "state_sync",
				state: this.state
			} satisfies ServerMessage)
		);
	}

	/**
	 * Handle WebSocket disconnections
	 */
	async onClose(connection: Connection): Promise<void> {
		console.log(`Client disconnected: ${connection.id}`);
	}

	/**
	 * Handle incoming HTTP requests (for RPC)
	 */
	async onRequest(request: Request): Promise<Response> {
		const url = new URL(request.url);

		// RPC endpoint for starting standup
		if (
			url.pathname === "/rpc/startDailyStandup" &&
			request.method === "POST"
		) {
			const result = await this.startDailyStandup();
			return Response.json(result);
		}

		// Manual trigger for testing
		if (url.pathname === "/trigger" && request.method === "POST") {
			const result = await this.startDailyStandup();
			return Response.json(result);
		}

		// Get current state
		if (url.pathname === "/state" && request.method === "GET") {
			return Response.json(this.state);
		}

		// Get all updates
		if (url.pathname === "/updates" && request.method === "GET") {
			const updates = this.sql<StandupUpdate>`
        SELECT * FROM updates ORDER BY date DESC, created_at DESC LIMIT 50
      `;
			return Response.json(updates);
		}

		return new Response("Not Found", { status: 404 });
	}
}
