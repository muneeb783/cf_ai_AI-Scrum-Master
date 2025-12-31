import { useState, useRef, useCallback, useEffect } from "react";
import { useAgent } from "agents/react";
import type { ServerMessage, ScrumAgentState, StandupUpdate } from "./types";
import { TEAM_MEMBERS, type TeamMember } from "./types";

// Message type for the UI
interface ChatMessage {
	id: string;
	type:
		| "standup_question"
		| "user_update"
		| "user_question"
		| "confirmation"
		| "summary"
		| "ai_response"
		| "follow_up"
		| "error"
		| "system";
	content: string;
	timestamp: Date;
	username?: string;
	updates?: StandupUpdate[];
	question?: string; // For AI responses, the original question
}

type InputMode = "update" | "question";

/**
 * Main Scrum Chat component
 */
function ScrumChat({ username }: { username: TeamMember }) {
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [input, setInput] = useState("");
	const [agentState, setAgentState] = useState<ScrumAgentState | null>(null);
	const [isConnected, setIsConnected] = useState(false);
	const [inputMode, setInputMode] = useState<InputMode>("question");
	const messagesEndRef = useRef<HTMLDivElement>(null);

	const scrollToBottom = useCallback(() => {
		messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
	}, []);

	useEffect(() => {
		scrollToBottom();
	}, [messages, scrollToBottom]);

	// Connect to the ScrumAgent
	const agent = useAgent({
		agent: "scrum-agent",
		name: "engineering-team"
	});

	// Set up message handler
	useEffect(() => {
		if (!agent) return;

		const handleMessage = (event: MessageEvent) => {
			try {
				const data = JSON.parse(event.data) as ServerMessage;
				handleServerMessage(data);
			} catch (e) {
				console.error("Failed to parse message:", e);
			}
		};

		const handleOpen = () => {
			setIsConnected(true);
			addSystemMessage("Connected to Scrum Master - Ask me anything about the team!");
		};

		const handleClose = () => {
			setIsConnected(false);
			addSystemMessage("Disconnected from Scrum Master");
		};

		agent.addEventListener("message", handleMessage);
		agent.addEventListener("open", handleOpen);
		agent.addEventListener("close", handleClose);

		return () => {
			agent.removeEventListener("message", handleMessage);
			agent.removeEventListener("open", handleOpen);
			agent.removeEventListener("close", handleClose);
		};
	}, [agent]);

	const addSystemMessage = (content: string) => {
		setMessages((prev) => [
			...prev,
			{
				id: crypto.randomUUID(),
				type: "system",
				content,
				timestamp: new Date()
			}
		]);
	};

	const handleServerMessage = (data: ServerMessage) => {
		switch (data.type) {
			case "state_sync":
				setAgentState(data.state);
				// Auto-switch to update mode when standup starts
				if (data.state.standupInProgress) {
					setInputMode("update");
				}
				break;

			case "standup_question":
				setMessages((prev) => [
					...prev,
					{
						id: crypto.randomUUID(),
						type: "standup_question",
						content: data.question,
						timestamp: new Date(),
						username: data.username
					}
				]);
				break;

			case "update_received":
				setMessages((prev) => [
					...prev,
					{
						id: crypto.randomUUID(),
						type: "confirmation",
						content: `Update recorded for ${data.username}${data.hasBlocker ? " (blocker noted)" : ""}`,
						timestamp: new Date()
					}
				]);
				break;

			case "standup_summary":
				setMessages((prev) => [
					...prev,
					{
						id: crypto.randomUUID(),
						type: "summary",
						content: data.summary,
						timestamp: new Date(),
						updates: data.updates
					}
				]);
				// Switch back to question mode after standup ends
				setInputMode("question");
				break;

			case "ai_response":
				setMessages((prev) => [
					...prev,
					{
						id: crypto.randomUUID(),
						type: "ai_response",
						content: data.answer,
						timestamp: new Date(),
						question: data.question,
						username: data.askedBy
					}
				]);
				break;

			case "follow_up_noted":
				setMessages((prev) => [
					...prev,
					{
						id: crypto.randomUUID(),
						type: "follow_up",
						content: data.message,
						timestamp: new Date()
					}
				]);
				break;

			case "error":
				setMessages((prev) => [
					...prev,
					{
						id: crypto.randomUUID(),
						type: "error",
						content: data.message,
						timestamp: new Date()
					}
				]);
				break;
		}
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!input.trim() || !agent) return;

		if (inputMode === "update") {
			// Send standup update
			agent.send(
				JSON.stringify({
					type: "user_update",
					username,
					message: input
				})
			);

			setMessages((prev) => [
				...prev,
				{
					id: crypto.randomUUID(),
					type: "user_update",
					content: input,
					timestamp: new Date(),
					username
				}
			]);
		} else {
			// Send question
			agent.send(
				JSON.stringify({
					type: "question",
					username,
					question: input
				})
			);

			setMessages((prev) => [
				...prev,
				{
					id: crypto.randomUUID(),
					type: "user_question",
					content: input,
					timestamp: new Date(),
					username
				}
			]);
		}

		setInput("");
	};

	const addFollowUp = (targetUsername: string | null, question: string) => {
		if (!agent) return;

		agent.send(
			JSON.stringify({
				type: "add_follow_up",
				username,
				targetUsername,
				question
			})
		);
	};

	const triggerStandup = async () => {
		try {
			const response = await fetch("/api/direct-trigger", { method: "POST" });
			const result = (await response.json()) as {
				success: boolean;
				error?: string;
			};
			if (result.success) {
				addSystemMessage("Standup triggered!");
				setInputMode("update");
			} else {
				addSystemMessage(
					`Failed to trigger standup: ${result.error || "Unknown error"}`
				);
			}
		} catch (error) {
			addSystemMessage(`Error: ${error}`);
		}
	};

	// Check if user needs to submit update
	const needsToSubmitUpdate =
		agentState?.standupInProgress &&
		agentState.pendingUsers.includes(username);

	return (
		<div className="flex flex-col h-screen bg-neutral-950 text-neutral-100">
			{/* Header */}
			<header className="border-b border-neutral-800 p-4">
				<div className="max-w-3xl mx-auto flex items-center justify-between">
					<div>
						<h1 className="text-xl font-semibold">Async Scrum Master</h1>
						<p className="text-sm text-neutral-400">
							Logged in as: <span className="text-blue-400">{username}</span>
						</p>
					</div>
					<div className="flex items-center gap-4">
						<span
							className={`text-xs px-2 py-1 rounded ${
								isConnected
									? "bg-green-900 text-green-300"
									: "bg-red-900 text-red-300"
							}`}
						>
							{isConnected ? "Connected" : "Disconnected"}
						</span>
						<button
							type="button"
							onClick={triggerStandup}
							className="text-sm px-3 py-1.5 bg-blue-600 hover:bg-blue-700 rounded transition-colors"
						>
							Trigger Standup
						</button>
					</div>
				</div>
			</header>

			{/* Status bar */}
			{agentState?.standupInProgress && (
				<div className="bg-blue-900/50 border-b border-blue-800 p-2 text-center text-sm">
					{needsToSubmitUpdate ? (
						<span className="text-yellow-300 font-medium">
							Your turn! Please submit your update below.
						</span>
					) : (
						<>
							Standup in progress - Waiting for:{" "}
							<span className="font-medium">
								{agentState.pendingUsers.join(", ") || "No one"}
							</span>
						</>
					)}
					{agentState.completedUsers.length > 0 && (
						<span className="text-green-400 ml-2">
							({agentState.completedUsers.join(", ")} completed)
						</span>
					)}
				</div>
			)}

			{/* Messages */}
			<div className="flex-1 overflow-y-auto p-4">
				<div className="max-w-3xl mx-auto space-y-4">
					{messages.length === 0 && (
						<div className="text-center text-neutral-500 py-12">
							<p className="text-lg mb-2">Welcome to Async Scrum Master!</p>
							<p className="text-sm">
								Ask questions about the team's progress anytime, or trigger a
								standup to collect updates.
							</p>
							<p className="text-xs mt-4 text-neutral-600">
								Try: "What is Alice working on?" or "Does anyone have blockers?"
							</p>
						</div>
					)}

					{messages.map((msg) => (
						<MessageBubble
							key={msg.id}
							message={msg}
							currentUser={username}
							onAddFollowUp={addFollowUp}
						/>
					))}
					<div ref={messagesEndRef} />
				</div>
			</div>

			{/* Input */}
			<div className="border-t border-neutral-800 p-4">
				<div className="max-w-3xl mx-auto">
					{/* Mode toggle */}
					<div className="flex gap-2 mb-3">
						<button
							type="button"
							onClick={() => setInputMode("question")}
							className={`text-xs px-3 py-1 rounded-full transition-colors ${
								inputMode === "question"
									? "bg-cyan-600 text-white"
									: "bg-neutral-800 text-neutral-400 hover:bg-neutral-700"
							}`}
						>
							Ask Question
						</button>
						<button
							type="button"
							onClick={() => setInputMode("update")}
							className={`text-xs px-3 py-1 rounded-full transition-colors ${
								inputMode === "update"
									? "bg-blue-600 text-white"
									: "bg-neutral-800 text-neutral-400 hover:bg-neutral-700"
							}`}
						>
							Submit Update
						</button>
						{needsToSubmitUpdate && inputMode !== "update" && (
							<span className="text-xs text-yellow-400 ml-2 self-center">
								← Switch to submit your standup
							</span>
						)}
					</div>

					<form onSubmit={handleSubmit} className="flex gap-2">
						<input
							type="text"
							value={input}
							onChange={(e) => setInput(e.target.value)}
							placeholder={
								inputMode === "question"
									? "Ask about team progress... (e.g., What is Bob working on?)"
									: "Enter your standup update..."
							}
							className="flex-1 bg-neutral-900 border border-neutral-700 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
							disabled={!isConnected}
						/>
						<button
							type="submit"
							disabled={!isConnected || !input.trim()}
							className={`px-4 py-2 rounded-lg transition-colors disabled:bg-neutral-700 disabled:cursor-not-allowed ${
								inputMode === "question"
									? "bg-cyan-600 hover:bg-cyan-700"
									: "bg-blue-600 hover:bg-blue-700"
							}`}
						>
							{inputMode === "question" ? "Ask" : "Send"}
						</button>
					</form>
				</div>
			</div>
		</div>
	);
}

/**
 * Individual message bubble component
 */
function MessageBubble({
	message,
	currentUser,
	onAddFollowUp
}: {
	message: ChatMessage;
	currentUser: string;
	onAddFollowUp: (targetUsername: string | null, question: string) => void;
}) {
	const [showFollowUpPrompt, setShowFollowUpPrompt] = useState(false);

	const handleAddFollowUp = () => {
		if (message.question) {
			onAddFollowUp(null, message.question);
			setShowFollowUpPrompt(false);
		}
	};

	return (
		<div className={`rounded-lg p-4 ${getMessageStyle(message.type)}`}>
			{/* Header based on message type */}
			{message.type === "standup_question" && message.username && (
				<div className="text-xs text-purple-400 mb-1">
					Standup question for {message.username}:
				</div>
			)}
			{message.type === "user_update" && message.username && (
				<div className="text-xs text-blue-400 mb-1">
					{message.username}'s update:
				</div>
			)}
			{message.type === "user_question" && message.username && (
				<div className="text-xs text-cyan-400 mb-1">
					{message.username} asks:
				</div>
			)}
			{message.type === "ai_response" && (
				<div className="text-xs text-teal-400 mb-1">Scrum Master:</div>
			)}

			{/* Content */}
			<div className="whitespace-pre-wrap">{message.content}</div>

			{/* Updates list for summaries */}
			{message.updates && (
				<div className="mt-3 pt-3 border-t border-neutral-700">
					<div className="text-xs text-neutral-400 mb-2">All updates:</div>
					{message.updates.map((u) => (
						<div key={u.id} className="text-sm mb-1">
							<span className="font-medium">{u.username}:</span> {u.status_text}
							{u.blocker && (
								<span className="text-red-400 ml-2">
									[Blocker: {u.blocker}]
								</span>
							)}
						</div>
					))}
				</div>
			)}

			{/* Follow-up suggestion for AI responses */}
			{message.type === "ai_response" &&
				message.content.toLowerCase().includes("next standup") && (
					<div className="mt-3 pt-3 border-t border-neutral-700">
						{!showFollowUpPrompt ? (
							<button
								type="button"
								onClick={() => setShowFollowUpPrompt(true)}
								className="text-xs text-cyan-400 hover:text-cyan-300 underline"
							>
								Add this as a follow-up for next standup?
							</button>
						) : (
							<div className="flex gap-2">
								<button
									type="button"
									onClick={handleAddFollowUp}
									className="text-xs px-2 py-1 bg-cyan-600 hover:bg-cyan-700 rounded"
								>
									Yes, ask in next standup
								</button>
								<button
									type="button"
									onClick={() => setShowFollowUpPrompt(false)}
									className="text-xs px-2 py-1 bg-neutral-700 hover:bg-neutral-600 rounded"
								>
									No thanks
								</button>
							</div>
						)}
					</div>
				)}

			{/* Timestamp */}
			<div className="text-xs text-neutral-500 mt-2">
				{message.timestamp.toLocaleTimeString()}
			</div>
		</div>
	);
}

/**
 * Get styling classes for message type
 */
function getMessageStyle(type: ChatMessage["type"]): string {
	switch (type) {
		case "standup_question":
			return "bg-purple-900/30 border border-purple-800";
		case "user_update":
			return "bg-blue-900/30 border border-blue-800 ml-8";
		case "user_question":
			return "bg-cyan-900/30 border border-cyan-800 ml-8";
		case "confirmation":
			return "bg-green-900/30 border border-green-800";
		case "summary":
			return "bg-amber-900/30 border border-amber-800";
		case "ai_response":
			return "bg-teal-900/30 border border-teal-800";
		case "follow_up":
			return "bg-indigo-900/30 border border-indigo-800";
		case "error":
			return "bg-red-900/30 border border-red-800";
		case "system":
			return "bg-neutral-800/50 border border-neutral-700 text-sm text-neutral-400";
		default:
			return "bg-neutral-800";
	}
}

/**
 * Login screen
 */
function LoginScreen({
	onSelect
}: {
	onSelect: (username: TeamMember) => void;
}) {
	return (
		<div className="min-h-screen bg-neutral-950 text-neutral-100 flex items-center justify-center">
			<div className="text-center">
				<h1 className="text-3xl font-bold mb-2">Async Scrum Master</h1>
				<p className="text-neutral-400 mb-8">Select your name to join</p>

				<div className="flex flex-col gap-3">
					{TEAM_MEMBERS.map((name) => (
						<button
							key={name}
							type="button"
							onClick={() => onSelect(name)}
							className="px-8 py-3 bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 rounded-lg text-lg transition-colors"
						>
							{name}
						</button>
					))}
				</div>

				<p className="text-xs text-neutral-500 mt-8">
					Standups run at 9 AM ET, Mon-Fri
					<br />
					Ask questions about team progress anytime!
				</p>
			</div>
		</div>
	);
}

/**
 * Main App component
 */
export default function App() {
	const [username, setUsername] = useState<TeamMember | null>(null);

	if (!username) {
		return <LoginScreen onSelect={setUsername} />;
	}

	return <ScrumChat username={username} />;
}
