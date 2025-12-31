# Async Scrum Master Agent

A serverless, stateful AI agent that automates daily standup meetings for teams. Built on Cloudflare Workers with Durable Objects, Workflows, and Workers AI (Llama 3.3).

## Features

- **Automated Daily Standups** - CRON-triggered at 9 AM ET (Monday-Friday)
- **Contextual Questions** - AI remembers previous blockers and asks relevant follow-ups
- **Interactive Q&A** - Team members can ask questions about progress anytime
- **Follow-up Tracking** - Unanswered questions are automatically asked in the next standup
- **Real-time Updates** - WebSocket-based chat with instant message delivery
- **Persistent Memory** - SQLite storage for update history and follow-ups
- **AI-Powered Summaries** - Automatic standup summaries when all updates are collected

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        Cloudflare Edge                          │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐    ┌──────────────────┐    ┌────────────────┐ │
│  │   Worker    │───▶│  StandupWorkflow │───▶│  ScrumAgent    │ │
│  │ (Entry Pt)  │    │  (CRON Trigger)  │    │ (Durable Obj)  │ │
│  └─────────────┘    └──────────────────┘    └───────┬────────┘ │
│         │                                           │          │
│         │           ┌──────────────────┐           │          │
│         └──────────▶│   Workers AI     │◀──────────┘          │
│                     │  (Llama 3.3)     │                       │
│                     └──────────────────┘                       │
│                              │                                  │
│                     ┌────────▼────────┐                        │
│                     │     SQLite      │                        │
│                     │  (Persistent)   │                        │
│                     └─────────────────┘                        │
└─────────────────────────────────────────────────────────────────┘
```

## Tech Stack

| Component | Technology |
|-----------|------------|
| Compute | Cloudflare Workers (TypeScript) |
| State | Durable Objects with SQLite |
| AI Model | Llama 3.3 70B (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) |
| Scheduling | Cloudflare Workflows + CRON Triggers |
| Frontend | React with `agents/react` hooks |
| Real-time | WebSockets via Durable Objects |

## Prerequisites

- [Node.js](https://nodejs.org/) (v18 or later)
- [Cloudflare Account](https://dash.cloudflare.com/sign-up) (free tier works)
- [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/install-and-update/)

## Quick Start

### 1. Clone and Install

```bash
git clone <repository-url>
cd cloudfare
npm install
```

### 2. Login to Cloudflare

```bash
npx wrangler login
```

### 3. Run Locally

```bash
npm run dev
```

Open http://localhost:5173 in your browser.

> **Note:** AI features require Cloudflare authentication as they use Workers AI remotely.

### 4. Deploy to Production

```bash
npm run deploy
```

## Running Instructions

### Local Development

1. Start the development server:
   ```bash
   npm run dev
   ```

2. Open the app at http://localhost:5173

3. Select a team member (Alice, Bob, or Charlie)

4. **Test the standup flow:**
   - Click "Trigger Standup" button
   - AI will generate personalized questions for each team member
   - Submit your update in the input field
   - Once all 3 team members submit, AI generates a summary

5. **Test the Q&A feature:**
   - Switch to "Ask Question" mode (cyan button)
   - Ask questions like:
     - "What is Alice working on?"
     - "Does anyone have blockers?"
     - "What was the team's progress yesterday?"

### Testing Components

#### 1. Trigger Standup Manually

Using the UI:
- Click the "Trigger Standup" button in the header

Using curl:
```bash
curl -X POST http://localhost:8787/api/direct-trigger
```

#### 2. Test CRON Trigger Locally

```bash
curl -X POST "http://localhost:8787/cdn-cgi/handler/scheduled"
```

#### 3. Test Q&A Chatbot

1. Select a user in the UI
2. Toggle to "Ask Question" mode
3. Type questions about team progress
4. AI responds using stored standup data

#### 4. Test Follow-up System

1. Ask a question the AI can't answer (e.g., about a ticket not mentioned)
2. AI will offer to add it as a follow-up
3. Click "Yes, ask in next standup"
4. Trigger a new standup - the question will be included

### Deployed Version

After deploying with `npm run deploy`:

1. Access your app at `https://async-scrum-master.<your-subdomain>.workers.dev`

2. The CRON trigger runs automatically at 9 AM ET (14:00 UTC), Monday-Friday

3. All team members can connect simultaneously from different browsers

## Project Structure

```
├── src/
│   ├── server.ts      # Worker entry point, routing, CRON handler
│   ├── agent.ts       # ScrumAgent Durable Object (main logic)
│   ├── workflow.ts    # StandupWorkflow (CRON orchestration)
│   ├── types.ts       # TypeScript interfaces
│   ├── app.tsx        # React frontend
│   ├── client.tsx     # React entry point
│   └── styles.css     # Tailwind styles
├── wrangler.jsonc     # Cloudflare configuration
├── vite.config.ts     # Vite build configuration
├── tsconfig.json      # TypeScript configuration
└── package.json       # Dependencies
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/direct-trigger` | POST | Manually trigger a standup |
| `/api/trigger-standup` | POST | Trigger via workflow |
| `/agents/scrum-agent/engineering-team` | WebSocket | Real-time chat connection |

## Database Schema

### updates table
```sql
CREATE TABLE updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  status_text TEXT NOT NULL,
  blocker TEXT,
  date TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### follow_ups table
```sql
CREATE TABLE follow_ups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_username TEXT,
  question TEXT NOT NULL,
  asked_by TEXT NOT NULL,
  ticket_reference TEXT,
  created_date TEXT NOT NULL,
  addressed BOOLEAN DEFAULT FALSE
);
```

## Configuration

### wrangler.jsonc

Key configuration options:

```jsonc
{
  "name": "async-scrum-master",
  "ai": { "binding": "AI", "remote": true },
  "durable_objects": {
    "bindings": [{ "name": "ScrumAgent", "class_name": "ScrumAgent" }]
  },
  "workflows": [{
    "name": "standup-workflow",
    "binding": "STANDUP_WORKFLOW",
    "class_name": "StandupWorkflow"
  }],
  "triggers": {
    "crons": ["0 14 * * 1-5"]  // 9 AM ET (14:00 UTC)
  }
}
```

### Changing the CRON Schedule

Edit the `crons` array in `wrangler.jsonc`:

```jsonc
"triggers": {
  "crons": ["0 14 * * 1-5"]  // Current: 9 AM ET, Mon-Fri
}
```

Common patterns:
- `0 14 * * 1-5` - 9 AM ET, weekdays
- `0 9 * * *` - 9 AM UTC, every day
- `0 15 * * 1-5` - 10 AM ET, weekdays

### Adding Team Members

Edit `TEAM_MEMBERS` in `src/types.ts`:

```typescript
export const TEAM_MEMBERS = ["Alice", "Bob", "Charlie", "David"] as const;
```

## Example Interaction

```
[9:00 AM - CRON Triggers]

Scrum Master → Alice: "Good morning Alice! Yesterday you mentioned
being blocked on API keys. Is that resolved? What's your update for today?"

Alice: "Yes, fixed the API issue. Now working on the dashboard UI.
No blockers today."

Scrum Master: "Update recorded for Alice"

[Later that day]

Bob: "What is Alice working on?"

Scrum Master: "Based on today's standup, Alice is working on the
dashboard UI. She resolved her previous blocker with API keys."

Bob: "Did anyone mention the deployment pipeline?"

Scrum Master: "No one mentioned the deployment pipeline in today's
standup. Would you like me to ask about this in the next standup?"

Bob: [clicks "Yes, ask in next standup"]

Scrum Master: "Got it! I'll ask the team about this in the next standup."

[Next day - Standup includes the follow-up question]
```

## Troubleshooting

### "You must be logged in to use wrangler dev in remote mode"

Run `npx wrangler login` to authenticate with Cloudflare.

### AI responses not working

Workers AI requires a Cloudflare account. Ensure you're logged in with `wrangler login`.

### WebSocket connection fails

Check that the agent name matches: `scrum-agent` (kebab-case of `ScrumAgent`).

### CRON not triggering

- Verify the schedule in `wrangler.jsonc`
- Check Cloudflare dashboard for CRON trigger logs
- Test manually with `curl -X POST http://localhost:8787/cdn-cgi/handler/scheduled`

## License

MIT
