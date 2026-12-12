# DocuMind – AI-Powered Document Q&A Chatbot

DocuMind lets you upload documents and ask questions about their contents. It searches the documents for relevant passages, then uses Google Gemini to write an answer grounded in those passages.

Website Link: https://documind-chatbot.vercel.app

## Why DocuMind?

Finding a detail in a long document can take time. With DocuMind, you can upload files to your private account, ask questions in everyday language, and get answers based on the text that was indexed. You can also request a summary.

## Features

- Account registration, login, and logout with a secure, HTTP-only session cookie
- PDF, DOCX, and TXT uploads (up to 10 files per upload request; 25 MB per file by default)
- Text extraction, chunking, and document indexing
- Semantic and keyword search using Gemini embeddings and FAISS
- Retrieval-Augmented Generation (RAG) answers and document summaries using Gemini
- Conversation history and document management, scoped to the signed-in account
- Streaming chat responses

## Technologies

| Area | Technology | How it is used |
| --- | --- | --- |
| Frontend | React, Vite | Web interface and development/build tooling |
| Backend | Node.js, Express.js | API, authentication, uploads, document processing, and chat |
| Language model | Google Gemini | Generates document answers and summaries |
| Embeddings | Gemini Embedding API (`gemini-embedding-001`) | Turns document chunks and questions into vectors |
| Vector search | FAISS | Finds vectors for relevant document chunks |
| Retrieval approach | Retrieval-Augmented Generation (RAG) | Supplies retrieved document context to Gemini |
| Application database | MongoDB (including MongoDB Atlas) | Stores user, document, and conversation records |
| Deployment | Vercel and Render | Hosts the frontend and backend |

## Architecture

```mermaid
flowchart TD
    U[User] --> FE[React and Vite frontend]
    FE --> BE[Node.js and Express API]
    BE <--> DB[(MongoDB Atlas<br/>users, document records, chats)]

    subgraph INGEST[Document ingestion]
        BE --> PROC[Extract document text and split into chunks]
        PROC --> EMB[Gemini Embedding API]
        EMB --> FAISS[(FAISS vector index)]
    end

    subgraph QA[Question answering]
        BE --> Q[User question]
        Q --> QEMB[Gemini Embedding API]
        QEMB --> RET[Retrieve relevant chunks from FAISS]
        FAISS -. indexed vectors .-> RET
        RET --> LLM[Gemini language model]
        LLM --> ANS[Document-based answer]
    end

    ANS --> FE
    FE --> U
```

The Express backend coordinates the services. Uploaded files are stored on the backend's local disk by default; MongoDB stores their records and chat history. FAISS stores the vectors and searchable chunk metadata on disk in the vector service.

## How it works

### Document ingestion

1. Create an account or sign in.
2. Upload a PDF, DOCX, or TXT file.
3. The backend extracts text. PDFs with little selectable text use Gemini OCR, with page numbers retained; DOCX and TXT content is treated as page 1.
4. The backend splits the text into overlapping chunks.
5. The vector service asks Gemini Embedding API to convert each chunk into a numeric vector.
6. FAISS indexes the vectors, along with the chunk information needed to retrieve the text later.

### Question answering

1. Ask a question about your indexed documents.
2. The backend sends the question to the vector service.
3. The vector service embeds the question and searches the selected documents in FAISS. It also uses keyword matching to help find exact terms.
4. The most relevant text chunks are sent to Gemini as context.
5. Gemini writes an answer using the retrieved document text.
6. The frontend displays the answer in the chat.

## RAG in simple terms

**Retrieval-Augmented Generation (RAG)** gives an AI model useful information from your documents when it answers a question. Instead of asking Gemini to answer from general knowledge alone, DocuMind first searches your files and supplies the relevant text.

- **Embeddings** are lists of numbers that represent the meaning of text. Text with similar meaning tends to have vectors that are near each other in vector search.
- **FAISS** is a library that indexes vectors and quickly searches for similar ones.
- **Relevant chunks** keep the context focused on the parts of a document that may answer the question.
- **Gemini** receives the question and retrieved text, then generates a readable answer from that context.

```mermaid
flowchart LR
    D[Document text] --> C[Text chunks]
    C --> E[Gemini creates embeddings]
    E --> F[(FAISS index)]
    Q[User question] --> QE[Gemini embeds question]
    QE --> F
    F --> R[Retrieve relevant chunks]
    R --> G[Gemini generates grounded answer]
    G --> A[Answer in chat]
```

## Project structure

```text
AI-Powered-Document-Q-A-Chatbot/
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── auth.jsx
│       ├── auth.css
│       ├── main.jsx
│       └── style.css
├── backend/
│   ├── middleware/
│   │   └── auth.js
│   ├── models/
│   │   ├── Chat.js
│   │   ├── Document.js
│   │   └── User.js
│   ├── routes/
│   │   └── authRoutes.js
│   ├── package.json
│   └── server.js
├── vector-service/
│   ├── Dockerfile
│   ├── main.py
│   └── requirements.txt
├── README.md
```

The vector service creates its active `faiss_data/` directory when it runs. The repository may also contain `faiss_data_sentence_transformers_backup/`, a separate backup index directory.

## Run locally

### Requirements

- Node.js **20.19 or newer**
- Python **3.11**
- A MongoDB database (local or MongoDB Atlas)
- A Google Gemini API key

### 1. Clone the repository

```bash
git clone https://github.com/A-Thiyagarajan/AI-Powered-Document-Q-A-Chatbot.git
cd AI-Powered-Document-Q-A-Chatbot
```

### 2. Configure environment variables

This repository does not include `.env.example` files. Create the following `.env` files yourself and replace each placeholder with your own values. Do not commit secrets.

Create `vector-service/.env`:

```dotenv
GEMINI_API_KEY=your_gemini_api_key
VECTOR_SERVICE_TOKEN=replace_with_a_long_random_token
# Optional: FAISS_DATA_DIR=./faiss_data
```

Create `backend/.env`:

```dotenv
MONGODB_URI=your_mongodb_connection_string
GEMINI_API_KEY=your_gemini_api_key
JWT_SECRET=replace_with_a_random_secret_at_least_32_characters_long
VECTOR_SERVICE_URL=http://127.0.0.1:8000
VECTOR_SERVICE_TOKEN=use_the_same_token_as_the_vector_service
FRONTEND_ORIGIN=http://localhost:5173
COOKIE_SECURE=false
COOKIE_SAME_SITE=lax
# Optional: PORT=5000
# Optional: MAX_FILE_MB=25
```

Create `frontend/.env`:

```dotenv
VITE_API_URL=http://localhost:5000/api
```

The Gemini key is used by both the backend (answer generation) and vector service (embeddings). `VECTOR_SERVICE_TOKEN` must match in the backend and vector service. Generate a fresh `JWT_SECRET` with at least 32 characters. Never put secrets in the frontend `.env` file.

### 3. Install and start the vector service

Open a terminal at the repository root:

```bash
cd vector-service
python -m venv .venv
```

Activate the environment, then install and start the service:

```bash
# Windows PowerShell
.venv\Scripts\Activate.ps1

# macOS or Linux: use this instead
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

Keep this terminal running.

### 4. Install and start the backend

Open a second terminal at the repository root:

```bash
cd backend
npm install
npm run dev
```

The API runs at `http://localhost:5000` by default. Keep this terminal running.

### 5. Install and start the frontend

Open a third terminal at the repository root:

```bash
cd frontend
npm install
npm run dev
```

Open the Vite URL printed in the terminal (usually `http://localhost:5173`), create an account, and upload a document.

## Live deployment

- **Frontend:** [documind-chatbot.vercel.app](https://documind-chatbot.vercel.app)
- **Backend API:** [documind-backend-tere.onrender.com](https://documind-backend-tere.onrender.com)
- **Backend health check:** [api/health](https://documind-backend-tere.onrender.com/api/health)
- **GitHub repository:** [AI-Powered-Document-Q-A-Chatbot](https://github.com/A-Thiyagarajan/AI-Powered-Document-Q-A-Chatbot)

The backend is an API service and does not define a homepage at `/`. Opening the backend root URL may show `Cannot GET /`; this is expected. Use the [health-check endpoint](https://documind-backend-tere.onrender.com/api/health) to check the API and its connected services.

## Troubleshooting

| Issue | What to check |
| --- | --- |
| Backend exits during startup | Check that `backend/.env` exists and `MONGODB_URI` is valid and reachable. |
| Authentication is unavailable | Set `JWT_SECRET` to a random value at least 32 characters long, then restart the backend. |
| Upload or indexing fails | Confirm the vector service is running, both services have the same `VECTOR_SERVICE_TOKEN`, and `GEMINI_API_KEY` is valid in both `.env` files. |
| Browser reports a CORS or network error | Check that `VITE_API_URL` ends in `/api` and `FRONTEND_ORIGIN` matches the frontend origin. Restart the affected services after changing environment variables. |
| File is rejected | Upload a PDF, DOCX, or TXT file with a matching file type. The default maximum is 25 MB per file. |
| A scanned PDF has no searchable text | The backend uses the configured Gemini API key to OCR scanned PDFs during indexing. Check that `GEMINI_API_KEY` is valid and that the selected Gemini model supports PDF input. |
| Port is already in use | Stop the other process using the port, or set the backend `PORT` to a free port and update `VITE_API_URL` to match. |

