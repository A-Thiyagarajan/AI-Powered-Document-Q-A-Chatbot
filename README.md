# DocuMind AI

Full stack document question answering with React, Express, MongoDB, Gemini, Sentence Transformers and a persistent FAISS service. Accounts use signed JWTs in HttpOnly cookies. Documents, vector retrieval and conversations are scoped to the authenticated account.

## Architecture

- `frontend/`: React/Vite responsive dashboard, upload UI, document selection, chat, source passages, summaries, recent conversations, and theme preference.
- `backend/`: Express API, MongoDB metadata and chat history, persistent local document storage, PDF/DOCX/TXT extraction, chunking, Gemini grounded responses.
- `vector-service/`: FastAPI and actual FAISS cosine-similarity index using normalized `all-MiniLM-L6-v2` embeddings; index and metadata reload from disk.

## Run locally

Requirements: Node.js 20.19+, Python 3.11+, MongoDB, and a Gemini API key.

1. Start MongoDB (local or Atlas) and set `backend/.env` based on `backend/.env.example`.
2. In `vector-service`, create a Python virtual environment, run `pip install -r requirements.txt`, then `uvicorn main:app --host 0.0.0.0 --port 8000`.
3. In `backend`, run `npm install`, configure `backend/.env`, then `npm run dev`.
4. In `frontend`, run `npm install`, copy `.env.example` to `.env`, then `npm run dev`.
5. Open the Vite URL and register an account, then upload PDF, DOCX or TXT documents, select indexed files, and ask questions.

## Authentication configuration

Set `JWT_SECRET` to a random value of at least 32 characters. `JWT_EXPIRES_IN` controls token expiry. The API stores the signed JWT in an HttpOnly cookie, so React never receives the token. Local development uses `COOKIE_SECURE=false` and `COOKIE_SAME_SITE=lax`. For separate Vercel and Render origins, set `COOKIE_SECURE=true` and `COOKIE_SAME_SITE=none`, and set `FRONTEND_ORIGIN` to the exact frontend origin. Set `VITE_API_URL` to the backend `/api` URL. Keep credentials enabled in the browser and CORS. Prefer custom domains under the same site when available because browsers may restrict cross-site cookies.

Authentication routes: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`. Forgot password is not exposed because no recovery workflow is configured.

## Existing data migration

Existing documents and chats have no trustworthy account owner. They remain in MongoDB with no `userId`, and therefore are excluded from all user-facing queries. Existing FAISS metadata remains on disk with no `owner_id` and is excluded from owner-filtered retrieval. Do not assign these records to the first account or infer ownership. Back up MongoDB and `vector-service/faiss_data` before rollout. To make legacy content available, have each rightful owner upload the original files into their account; this creates newly owned documents and vectors. Unowned legacy records can be archived or removed manually after backup. No automatic reassignment or migration is performed.

Chat history migration follows the same policy: ownerless chats remain inaccessible to accounts. The existing unique conversation/document IDs are retained.

`GEMINI_API_KEY` is only read by the backend. Set a strong shared `VECTOR_SERVICE_TOKEN` on both services. Configure MongoDB and all service URLs with environment variables. The default upload limit is 25 MB and may be changed with `MAX_FILE_MB`.

## Data and limitations

For local development, files live in `backend/uploads` and FAISS data in `vector-service/faiss_data`. Both must be mounted on persistent disks in deployment. For multi-instance backend hosting, use an object store and adjust the storage adapter before scaling. DOCX and TXT extraction cannot reliably infer page numbers; these are represented as page 1. PDF page numbers are derived from extracted page breaks where available. The API intentionally fails clearly when Gemini or the vector service is not configured.

## Deployment

- **MongoDB Atlas:** set `MONGODB_URI` to the Atlas connection string.
- **Python vector service:** build from `vector-service/Dockerfile`, expose port 8000 internally, attach persistent storage at `/var/data`, and set `VECTOR_SERVICE_TOKEN`, `FAISS_DATA_DIR=/var/data/faiss_data`, and optionally `EMBEDDING_MODEL`/`RELEVANCE_THRESHOLD`.
- **Node backend:** deploy `backend` with `npm install` and `npm start`. Attach a persistent disk and set `UPLOAD_DIR` to a directory on it. Set `MONGODB_URI`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `VECTOR_SERVICE_URL`, `VECTOR_SERVICE_TOKEN`, `FRONTEND_ORIGIN`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=none`, `MAX_FILE_MB`, `CHUNK_SIZE`, and `CHUNK_OVERLAP`.
- **Vercel frontend:** set the root directory to `frontend`, build with `npm run build`, output `dist`, and set `VITE_API_URL` to the backend `/api` URL. Configure backend CORS `FRONTEND_ORIGIN` to the deployed frontend origin.

## API

- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`
- `POST /api/documents/upload` multipart field `files` (up to 10 files; authenticated)
- `GET /api/documents`, `GET /api/documents/:id`, `DELETE /api/documents/:id`
- `POST /api/documents/:id/summarize`
- `POST /api/chat/ask` JSON `{question, conversationId?, documentIds[]}`
- `GET /api/chat/history`, `GET /api/chat/history/:conversationId`, `PATCH` and `DELETE` on that history path
- `GET /api/health`
- `POST /api/chat/ask/stream` streams chat tokens over Server-Sent Events; `POST /api/chat/ask` remains available for JSON clients.
- Vector service: `POST /ingest`, `POST /search`, `DELETE /documents/{document_id}`, `GET /health`

## Retrieval and latency diagnostics

The vector service keeps one FAISS index per document in memory, rebuilding those caches once at startup from the persisted FAISS vectors. It adds new document embeddings incrementally and never reconstructs a selected-document index for each question. Search combines cosine similarity with exact token matching, which helps short queries such as `CGPA` and `Java` when the keyword is present in a chunk. One- and two-word semantic-only matches use the separately configurable `SHORT_QUERY_THRESHOLD`; keyword matches are allowed below that cosine threshold. Retrieved context remains scoped to the selected document IDs.

Set `RELEVANCE_THRESHOLD` and `SHORT_QUERY_THRESHOLD` in `vector-service/.env`. Node reads `CHAT_TOP_K` (3 to 5), `GEMINI_THINKING_LEVEL` (defaults to `LOW` for Gemini 3.x), `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_ATTEMPTS`, and `VECTOR_TIMEOUT_MS` from `backend/.env`. The Node and vector services emit `[PERFORMANCE]`, `[INGEST]`, and `[RETRIEVAL]` console logs with measured stage durations, embedding dimensions, chunk/vector counts, scores, and short redacted chunk excerpts. Gemini streaming sends tokens as they arrive; the first-token timer is measured from the SDK request start.

PDF extraction logs a warning when fewer than 500 text characters are available. `pdf-parse` extracts the PDF's text layer; image-only/scanned text requires OCR, which is not bundled. The warning makes that limitation visible rather than treating hidden image text as searchable.

## Operational notes

Uploads are extension-checked, size-limited, stored under generated names, and never served as executable content. Selected document IDs scope FAISS retrieval. Deletion removes the file, metadata and vectors. Documents and chat history are scoped to authenticated accounts. Keep MongoDB and FAISS storage backed up together. `GET /api/health` reports MongoDB connectivity.

## PowerShell run and verification

Configure `backend/.env` with a MongoDB URI, Gemini key, vector URL/token, and a fresh JWT secret. Set up `COOKIE_SECURE=false`, `COOKIE_SAME_SITE=lax`, and `FRONTEND_ORIGIN=http://localhost:5173` locally. Then run these commands in three PowerShell terminals from the repository root:

Generate a local JWT secret in PowerShell with:

```powershell
[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

```powershell
Set-Location .\vector-service
Copy-Item .env.example .env
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

```powershell
Set-Location .\backend
npm install
npm run dev
```

```powershell
Set-Location .\frontend
npm install
npm run dev
```

In the browser, register User A, upload a document, ask a question and confirm citations and conversation history. Log out, register User B, and confirm User A's files and chats are absent. Try the document and conversation IDs captured from User A while signed in as User B; each request should return 404 or 403. Confirm User B cannot delete, summarize, reindex, preview, or retrieve User A's content. Log back into User A and confirm the original document and conversation remain. Finally, clear the `documind_session` cookie in browser devtools and confirm protected API requests return 401 and the app returns to sign in. Repeat a streaming question and a non-streaming `POST /api/chat/ask` request with credentials to verify both paths.
