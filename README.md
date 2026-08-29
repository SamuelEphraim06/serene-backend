# Serene — AI Adaptive Therapy Platform

> *Your mind, understood.*

A full-stack AI mental health companion built on Node.js, Supabase, and the OpenAI OpenAI API. Uses a Retrieval-Augmented Generation (RAG) pipeline to ground every AI response in evidence-based CBT, DBT, and ACT clinical knowledge.

---

## Project Structure

```
serene-backend/
├── middleware/
│   └── auth.js                  JWT verification for protected routes
├── routes/
│   ├── auth.js                  Register, login, logout, token refresh
│   ├── users.js                 User profile management
│   ├── checkins.js              Daily mood and anxiety tracking
│   ├── chat.js                  AI therapy chat with RAG pipeline
│   ├── thoughts.js              CBT thought records and AI analysis
│   └── insights.js              AI-generated weekly wellbeing insights
├── services/
│   ├── safety.js                Crisis detection (never delegated to LLM)
│   ├── embeddings.js            OpenAI text embedding wrapper
│   ├── retrieval.js             pgvector semantic search (RAG retrieval)
│   └── memory.js                Post-session memory extraction and storage
├── scripts/
│   └── ingest-clinical-data.js  Populates the clinical knowledge base
├── schema.sql                   Complete Supabase database schema
├── server.js                    Main entry point
├── package.json
├── .env.example                 Environment variable template
└── .gitignore
```

---

## Setup — Step by Step

### 1. Prerequisites

- Node.js 18 or higher (`node -v` to check)
- A Supabase account — free at supabase.com
- An OpenAI account — console.openai.com
- An OpenAI account — platform.openai.com (for RAG embeddings only, very cheap)

---

### 2. Clone or unzip the project

```bash
cd ~/Documents
# Unzip the downloaded file, then:
cd serene-backend
```

---

### 3. Set up environment variables

```bash
cp .env.example .env
```

Open `.env` in VS Code and fill in these values:

| Variable | Where to get it |
|---|---|
| `SUPABASE_URL` | supabase.com → your project → Settings → API → Project URL |
| `SUPABASE_ANON_KEY` | supabase.com → Settings → API → anon public key |
| `SUPABASE_SERVICE_ROLE_KEY` | supabase.com → Settings → API → service_role key |
| `OPENAI_API_KEY` | console.openai.com → API Keys → Create Key |
| `OPENAI_API_KEY` | platform.openai.com → API Keys → Create Key |

Leave `PORT`, `NODE_ENV`, and `FRONTEND_URL` as they are for local development.

---

### 4. Install dependencies

```bash
npm install
```

---

### 5. Set up the database

1. Go to **supabase.com** → your project → **SQL Editor** → **New Query**
2. Open `schema.sql` from this project folder
3. Copy the entire contents and paste into the SQL Editor
4. Click **Run**
5. You should see "Success. No rows returned"

This creates all 7 tables, RLS policies, pgvector indexes, and the two retrieval functions used by the RAG pipeline.

**Verify it worked** — run this in the SQL Editor:

```sql
select table_name from information_schema.tables
where table_schema = 'public'
order by table_name;
```

You should see: `chat_messages`, `chat_sessions`, `checkins`, `clinical_knowledge`, `thought_records`, `user_memory`, `users`

---

### 6. Populate the clinical knowledge base (RAG)

This only needs to run once. It reads the clinical content in `scripts/ingest-clinical-data.js`, generates embeddings for each chunk using OpenAI, and stores them in Supabase.

```bash
npm run ingest
```

Expected output:

```
============================================================
 SERENE — Clinical Knowledge Ingestion
============================================================
 Chunks to ingest: 13
 Clearing existing knowledge base...

  ✓ [1/13] cognitive_restructuring
  ✓ [2/13] cognitive_distortions
  ✓ [3/13] behavioural_activation
  ...
  ✓ [13/13] cognitive_defusion

============================================================
 ✅ Ingestion complete: 13 succeeded, 0 failed
============================================================
```

If any chunks fail, check your `OPENAI_API_KEY` in `.env` and that you have credit on your OpenAI account.

---

### 7. Start the development server

```bash
npm run dev
```

Expected output:

```
============================================================
 SERENE API — v2.0.0
============================================================
 Status:     Running
 Port:       3001
 Health:     http://localhost:3001/health
 RAG:        ✅ Enabled
 Env:        development
============================================================
```

Open a browser and go to `http://localhost:3001/health`

You should see:
```json
{"status":"ok","version":"2.0.0","rag":true,"timestamp":"..."}
```

---

## API Reference

### Auth
| Method | Endpoint | Description | Auth required |
|---|---|---|---|
| POST | `/api/auth/register` | Create account | No |
| POST | `/api/auth/login` | Log in | No |
| POST | `/api/auth/logout` | Log out | No |
| POST | `/api/auth/refresh` | Refresh token | No |

### Users
| Method | Endpoint | Description | Auth required |
|---|---|---|---|
| GET | `/api/users/me` | Get profile | Yes |
| PUT | `/api/users/me` | Update profile | Yes |

### Check-Ins
| Method | Endpoint | Description | Auth required |
|---|---|---|---|
| POST | `/api/checkins` | Save today's check-in | Yes |
| GET | `/api/checkins/today` | Get today's check-in | Yes |
| GET | `/api/checkins/week` | Get last 7 days | Yes |
| GET | `/api/checkins` | Full paginated history | Yes |

### Chat
| Method | Endpoint | Description | Auth required |
|---|---|---|---|
| POST | `/api/chat/message` | Send message to AI | Yes |
| GET | `/api/chat/history` | Get session history | Yes |
| POST | `/api/chat/new` | Start new session | Yes |
| POST | `/api/chat/end` | End session + extract memory | Yes |

### CBT Tools
| Method | Endpoint | Description | Auth required |
|---|---|---|---|
| POST | `/api/thoughts` | Save thought record | Yes |
| GET | `/api/thoughts` | Get all thought records | Yes |
| GET | `/api/thoughts/:id` | Get one thought record | Yes |
| POST | `/api/thoughts/:id/analyze` | AI analysis | Yes |

### Insights
| Method | Endpoint | Description | Auth required |
|---|---|---|---|
| GET | `/api/insights` | Full AI insights (14-day) | Yes |
| GET | `/api/insights/summary` | Quick weekly stats | Yes |

---

## Deploying to Railway

1. Push your code to GitHub (make sure `.env` is in `.gitignore`)
2. Go to railway.app → New Project → Deploy from GitHub
3. Select your repository
4. Go to Variables and add every key from your `.env` file
5. Set `NODE_ENV=production` and `FRONTEND_URL=https://your-netlify-url.netlify.app`
6. Railway deploys automatically on every push to main

Your live URL will be something like `https://serene-backend-production.up.railway.app`

---

## Technology Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 18+ |
| Framework | Express.js |
| Database | Supabase (PostgreSQL) |
| Authentication | Supabase Auth (JWT) |
| AI — Therapy | OpenAI OpenAI Haiku |
| AI — Embeddings | OpenAI text-embedding-3-small |
| Vector Search | pgvector (Supabase extension) |
| Deployment | Railway |
| Frontend | Netlify |

---

## Safety Architecture

Crisis detection runs on every incoming user message and every outgoing AI response using hard-coded keyword and pattern matching — never delegated to the language model. If triggered, the user receives emergency resources immediately and no AI call is made.

Crisis resources provided: 988 Suicide and Crisis Lifeline (US), Crisis Text Line (741741), and findahelpline.com for international users.

---

## Academic Context

This project was built as a school project demonstrating full-stack AI application development, Retrieval-Augmented Generation (RAG) pipeline architecture, clinical safety system design, and RESTful API development with Node.js and Supabase.
