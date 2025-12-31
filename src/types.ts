// Environment bindings
export interface Env {
	AI: Ai;
	ScrumAgent: DurableObjectNamespace;
	STANDUP_WORKFLOW: {
		create(options: { id: string; params: StandupParams }): Promise<{ id: string }>;
	};
}

// SQLite row type for updates table
export interface StandupUpdate {
	id: number;
	username: string;
	status_text: string;
	blocker: string | null;
	date: string; // ISO format YYYY-MM-DD
	created_at: string;
}

// SQLite row type for follow-up questions
export interface FollowUp {
	id: number;
	target_username: string | null; // Who should answer (null = whole team)
	question: string; // What to ask
	asked_by: string; // Who asked
	ticket_reference: string | null; // Optional ticket ID
	created_date: string;
	addressed: boolean;
}

// Agent state type (ephemeral session state)
export interface ScrumAgentState {
	currentDate: string | null;
	pendingUsers: string[];
	completedUsers: string[];
	standupInProgress: boolean;
}

// WebSocket message types (server -> client)
export interface StandupQuestionMessage {
	type: "standup_question";
	username: string;
	question: string;
	previousBlocker?: string;
}

export interface UpdateReceivedMessage {
	type: "update_received";
	username: string;
	status: string;
	hasBlocker: boolean;
}

export interface StandupSummaryMessage {
	type: "standup_summary";
	date: string;
	summary: string;
	updates: StandupUpdate[];
}

export interface StateSyncMessage {
	type: "state_sync";
	state: ScrumAgentState;
}

export interface ErrorMessage {
	type: "error";
	message: string;
}

// New: AI response to a question
export interface AIResponseMessage {
	type: "ai_response";
	question: string;
	answer: string;
	askedBy: string;
	followUpNoted?: boolean; // If AI noted to ask in next standup
}

// New: Follow-up confirmation
export interface FollowUpNotedMessage {
	type: "follow_up_noted";
	targetUsername: string | null;
	question: string;
	message: string;
}

export type ServerMessage =
	| StandupQuestionMessage
	| UpdateReceivedMessage
	| StandupSummaryMessage
	| StateSyncMessage
	| ErrorMessage
	| AIResponseMessage
	| FollowUpNotedMessage;

// WebSocket message types (client -> server)
export interface UserUpdateMessage {
	type: "user_update";
	username: string;
	message: string;
}

// New: Question/inquiry message
export interface QuestionMessage {
	type: "question";
	username: string; // Who is asking
	question: string;
}

// New: Request to add follow-up for next standup
export interface AddFollowUpMessage {
	type: "add_follow_up";
	username: string; // Who is requesting
	targetUsername: string | null; // Who should answer (null = team)
	question: string;
}

export type ClientMessage = UserUpdateMessage | QuestionMessage | AddFollowUpMessage;

// AI extraction result
export interface ExtractedUpdate {
	status: string;
	blocker: string | null;
}

// Workflow params
export interface StandupParams {
	teamId: string;
}

// Team configuration
export const TEAM_MEMBERS = ["Alice", "Bob", "Charlie"] as const;
export type TeamMember = (typeof TEAM_MEMBERS)[number];
