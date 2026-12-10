
import hmac
import json
import math
import os
import re
import threading
import time
from collections import defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

import faiss
import httpx
import numpy as np
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field


# ---------------------------------------------------------
# CONFIGURATION
# ---------------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

SERVICE_TOKEN = os.getenv("VECTOR_SERVICE_TOKEN", "").strip()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()

DATA_SETTING = Path(os.getenv("FAISS_DATA_DIR", "./faiss_data"))
DATA = DATA_SETTING if DATA_SETTING.is_absolute() else BASE_DIR / DATA_SETTING

DATA.mkdir(parents=True, exist_ok=True)

INDEX_FILE = DATA / "index.faiss"
META_FILE = DATA / "metadata.json"

MODEL_NAME = "gemini-embedding-001"
DIMENSION = 384

GEMINI_EMBEDDING_URL = (
    "https://generativelanguage.googleapis.com/"
    "v1beta/models/gemini-embedding-001:batchEmbedContents"
)

RELEVANCE_THRESHOLD = float(
    os.getenv("RELEVANCE_THRESHOLD", "0.20")
)

SHORT_QUERY_THRESHOLD = float(
    os.getenv("SHORT_QUERY_THRESHOLD", "0.32")
)

MAX_TOP_K = 20
MAX_SEMANTIC_CANDIDATES = 60
EMBEDDING_BATCH_SIZE = 50

TOKEN_RE = re.compile(r"[a-z0-9]+", re.IGNORECASE)


# ---------------------------------------------------------
# VALIDATE CONFIGURATION
# ---------------------------------------------------------

if not GEMINI_API_KEY:
    raise RuntimeError(
        "GEMINI_API_KEY is missing. "
        "Configure it in the environment or vector-service/.env"
    )

print(
    f"[VECTOR] Using embedding model: {MODEL_NAME}",
    flush=True
)

print(
    f"[VECTOR] Embedding dimension: {DIMENSION}",
    flush=True
)


# ---------------------------------------------------------
# STOP WORDS
# ---------------------------------------------------------

STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by",
    "do", "does", "for", "from", "how", "i", "in",
    "is", "it", "of", "on", "or", "please", "tell",
    "that", "the", "this", "to", "was", "were",
    "what", "when", "where", "which", "who", "why",
    "with", "my", "your", "me", "we", "our", "you",
    "can", "could", "would", "should", "about",
    "give", "show", "provide", "find", "list",
    "summarize", "summary", "document", "resume", "cv"
}


# ---------------------------------------------------------
# SYNONYM / KEYWORD NORMALIZATION
# ---------------------------------------------------------

SYNONYM_MAP = {
    # Education
    "educational": "education",
    "qualification": "education",
    "qualifications": "education",
    "academic": "education",
    "academics": "education",
    "schooling": "education",
    "degree": "education",
    "degrees": "education",
    "study": "education",
    "studies": "education",
    "studied": "education",

    # Employment / experience
    "employment": "experience",
    "employed": "experience",
    "internship": "experience",
    "internships": "experience",
    "work": "experience",
    "worked": "experience",
    "working": "experience",

    # Skills
    "abilities": "skills",
    "ability": "skills",
    "expertise": "skills",
    "proficiencies": "skills",
    "proficiency": "skills",

    # Projects
    "project": "projects",
    "assignments": "projects",

    # Achievements
    "achievement": "achievements",
    "awards": "achievements",
    "award": "achievements",

    # Results / grades
    "percentage": "grade",
    "percentages": "grade",
    "marks": "grade",
    "score": "grade",
    "scores": "grade",
    "cgpa": "cgpa",
    "gpa": "cgpa"
}


def normalize_token(token: str) -> str:
    token = token.lower().strip()
    return SYNONYM_MAP.get(token, token)


def tokenize(text: str) -> Set[str]:
    raw_tokens = TOKEN_RE.findall(text or "")

    normalized = set()

    for token in raw_tokens:
        token = token.lower()

        if token in STOP_WORDS:
            continue

        normalized_token = normalize_token(token)

        if normalized_token and normalized_token not in STOP_WORDS:
            normalized.add(normalized_token)

    return normalized


# ---------------------------------------------------------
# DIAGNOSTIC SNIPPET
# ---------------------------------------------------------

def diagnostic_snippet(
    text: str,
    terms: Set[str],
    limit: int = 280
) -> str:

    text = text or ""
    lower = text.lower()

    positions = [
        lower.find(term)
        for term in terms
        if lower.find(term) >= 0
    ]

    start = (
        max(0, min(positions) - limit // 3)
        if positions
        else 0
    )

    snippet = text[start:start + limit].replace("\n", " ")

    snippet = re.sub(
        r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}",
        "[email]",
        snippet
    )

    snippet = re.sub(
        r"(?<!\w)\+?\d[\d\s().-]{7,}\d(?!\w)",
        "[phone]",
        snippet
    )

    return snippet


# ---------------------------------------------------------
# THREAD LOCKS
# ---------------------------------------------------------

data_lock = threading.RLock()
embedding_lock = threading.Lock()


# ---------------------------------------------------------
# GEMINI EMBEDDING GENERATION
# ---------------------------------------------------------

def embed_texts(texts: List[str]) -> np.ndarray:
    """
    Generate normalized 384-dimensional embeddings
    using Google's gemini-embedding-001 model.

    Supports batch embedding for document ingestion.
    """

    if not texts:
        return np.empty(
            (0, DIMENSION),
            dtype="float32"
        )

    all_vectors = []

    headers = {
        "x-goog-api-key": GEMINI_API_KEY,
        "Content-Type": "application/json"
    }

    try:

        with httpx.Client(timeout=90.0) as client:

            for start in range(
                0,
                len(texts),
                EMBEDDING_BATCH_SIZE
            ):

                batch = texts[
                    start:start + EMBEDDING_BATCH_SIZE
                ]

                requests = [
                    {
                        "model": f"models/{MODEL_NAME}",
                        "content": {
                            "parts": [
                                {"text": text}
                            ]
                        },
                        "outputDimensionality": DIMENSION
                    }
                    for text in batch
                ]

                response = client.post(
                    GEMINI_EMBEDDING_URL,
                    headers=headers,
                    json={
                        "requests": requests
                    }
                )

                if response.status_code != 200:

                    print(
                        "[GEMINI] API error:",
                        response.text[:1000],
                        flush=True
                    )

                    raise RuntimeError(
                        "Gemini embedding API returned "
                        f"HTTP {response.status_code}"
                    )

                data = response.json()

                embeddings = data.get("embeddings", [])

                if len(embeddings) != len(batch):
                    raise RuntimeError(
                        "Gemini returned an unexpected "
                        "number of embeddings"
                    )

                for item in embeddings:

                    values = item.get("values", [])

                    if len(values) != DIMENSION:
                        raise RuntimeError(
                            "Embedding dimension mismatch. "
                            f"Expected {DIMENSION}, "
                            f"received {len(values)}"
                        )

                    all_vectors.append(values)

    except httpx.TimeoutException as exc:

        raise RuntimeError(
            "Gemini embedding request timed out"
        ) from exc

    except httpx.HTTPError as exc:

        raise RuntimeError(
            f"Gemini connection error: {exc}"
        ) from exc

    except (ValueError, KeyError, TypeError) as exc:

        raise RuntimeError(
            f"Invalid Gemini embedding response: {exc}"
        ) from exc

    vectors = np.asarray(
        all_vectors,
        dtype="float32"
    )

    if vectors.shape != (len(texts), DIMENSION):
        raise RuntimeError(
            f"Invalid embedding shape: {vectors.shape}"
        )

    # Normalize embeddings so FAISS inner-product search
    # behaves like cosine similarity.
    faiss.normalize_L2(vectors)

    return vectors


# ---------------------------------------------------------
# LOAD FAISS INDEX AND METADATA
# ---------------------------------------------------------

if INDEX_FILE.exists():

    index = faiss.read_index(
        str(INDEX_FILE)
    )

else:

    index = faiss.IndexFlatIP(DIMENSION)


if META_FILE.exists():

    metadata = json.loads(
        META_FILE.read_text(encoding="utf-8")
    )

else:

    metadata = []


if not isinstance(metadata, list):
    raise RuntimeError(
        "metadata.json must contain a JSON array"
    )


if (
    index.d != DIMENSION
    or index.ntotal != len(metadata)
):
    raise RuntimeError(
        "FAISS/metadata mismatch: "
        f"index={index.ntotal}, "
        f"metadata={len(metadata)}, "
        f"dimension={index.d}, "
        f"expected={DIMENSION}"
    )


# ---------------------------------------------------------
# DOCUMENT CACHES
# ---------------------------------------------------------

document_indexes: Dict[str, faiss.IndexFlatIP] = {}

chunks_by_document: Dict[str, List[dict]] = {}

document_terms: Dict[str, List[Set[str]]] = {}

term_postings: Dict[
    str,
    Dict[str, Set[int]]
] = defaultdict(dict)


# ---------------------------------------------------------
# CACHE DOCUMENT
# ---------------------------------------------------------

def cache_document(
    document_id: str,
    chunks: List[dict],
    vectors: np.ndarray
) -> None:

    doc_index = faiss.IndexFlatIP(DIMENSION)

    if len(vectors):
        doc_index.add(
            np.asarray(
                vectors,
                dtype="float32"
            )
        )

    document_indexes[document_id] = doc_index

    chunks_by_document[document_id] = chunks

    per_chunk_terms = []

    for local_index, chunk in enumerate(chunks):

        terms = tokenize(
            chunk.get("text", "")
        )

        per_chunk_terms.append(terms)

        for term in terms:

            term_postings[term].setdefault(
                document_id,
                set()
            ).add(local_index)

    document_terms[document_id] = per_chunk_terms


# ---------------------------------------------------------
# REMOVE DOCUMENT CACHE
# ---------------------------------------------------------

def remove_cached_document(document_id: str) -> None:

    old_terms = document_terms.pop(
        document_id,
        []
    )

    for terms in old_terms:

        for term in terms:

            docs = term_postings.get(term)

            if docs is not None:

                docs.pop(document_id, None)

                if not docs:
                    term_postings.pop(term, None)

    document_indexes.pop(
        document_id,
        None
    )

    chunks_by_document.pop(
        document_id,
        None
    )


# ---------------------------------------------------------
# REBUILD DOCUMENT CACHES
# ---------------------------------------------------------

def rebuild_document_caches() -> None:

    grouped_chunks: Dict[str, List[dict]] = defaultdict(list)

    grouped_vectors: Dict[str, List[np.ndarray]] = defaultdict(list)

    for global_position, item in enumerate(metadata):

        doc_id = item.get("document_id")

        if not doc_id:
            raise RuntimeError(
                f"Vector metadata at position {global_position} "
                f"has no document_id"
            )

        grouped_chunks[doc_id].append(item)

        grouped_vectors[doc_id].append(
            index.reconstruct(global_position)
        )

    for doc_id, chunks in grouped_chunks.items():

        vectors = np.asarray(
            grouped_vectors[doc_id],
            dtype="float32"
        )

        cache_document(
            doc_id,
            chunks,
            vectors
        )

    print(
        f"[VECTOR] Restored {len(document_indexes)} documents "
        f"and {index.ntotal} vectors from disk",
        flush=True
    )


rebuild_document_caches()


# ---------------------------------------------------------
# FASTAPI APPLICATION
# ---------------------------------------------------------

app = FastAPI(
    title="DocuMind AI Vector Service",
    version="2.0.0"
)


# ---------------------------------------------------------
# AUTHENTICATION
# ---------------------------------------------------------

def auth(x_service_token: Optional[str]) -> None:

    if not SERVICE_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="Vector service token is not configured"
        )

    if (
        not x_service_token
        or not hmac.compare_digest(
            x_service_token,
            SERVICE_TOKEN
        )
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid service token"
        )


# ---------------------------------------------------------
# PERSISTENCE
# ---------------------------------------------------------

def persist() -> None:

    index_temp = DATA / "index.tmp"
    metadata_temp = DATA / "metadata.tmp"

    try:

        faiss.write_index(
            index,
            str(index_temp)
        )

        metadata_temp.write_text(
            json.dumps(
                metadata,
                ensure_ascii=False
            ),
            encoding="utf-8"
        )

        os.replace(
            index_temp,
            INDEX_FILE
        )

        os.replace(
            metadata_temp,
            META_FILE
        )

    finally:

        if index_temp.exists():
            index_temp.unlink()

        if metadata_temp.exists():
            metadata_temp.unlink()


# ---------------------------------------------------------
# REQUEST MODELS
# ---------------------------------------------------------

class Chunk(BaseModel):

    text: str

    page: Optional[int] = None

    documentId: str

    documentName: str

    chunkId: int


class Ingest(BaseModel):

    document_id: str
    owner_id: str

    chunks: List[Chunk]


class Search(BaseModel):

    query: str
    owner_id: str

    document_ids: List[str] = Field(
        default_factory=list
    )

    top_k: int = Field(
        default=5,
        ge=1,
        le=MAX_TOP_K
    )


# ---------------------------------------------------------
# HEALTH CHECK
# ---------------------------------------------------------

@app.get("/health")
def health():

    with data_lock:

        return {
            "ok": True,
            "vectors": index.ntotal,
            "documents": len(document_indexes),
            "model": MODEL_NAME,
            "dimension": DIMENSION,
            "relevance_threshold": RELEVANCE_THRESHOLD,
            "short_query_threshold": SHORT_QUERY_THRESHOLD,
            "keyword_normalization": True
        }


# ---------------------------------------------------------
# DOCUMENT INGESTION
# ---------------------------------------------------------

@app.post("/ingest")
def ingest(
    body: Ingest,
    x_service_token: Optional[str] = Header(
        None,
        alias="X-Service-Token"
    )
):

    global index, metadata

    auth(x_service_token)

    if not body.document_id or not body.chunks:
        raise HTTPException(
            status_code=400,
            detail="document_id and nonempty chunks are required"
        )

    if any(
        chunk.documentId != body.document_id
        or not chunk.text.strip()
        for chunk in body.chunks
    ):
        raise HTTPException(
            status_code=400,
            detail="Invalid chunk metadata or empty text"
        )

    # -----------------------------------------------------
    # GEMINI EMBEDDINGS
    # -----------------------------------------------------

    embed_started = time.perf_counter()

    try:

        with embedding_lock:

            vectors = embed_texts(
                [
                    chunk.text
                    for chunk in body.chunks
                ]
            )

    except RuntimeError as exc:

        raise HTTPException(
            status_code=502,
            detail=str(exc)
        )

    embed_ms = (
        time.perf_counter() - embed_started
    ) * 1000

    new_metadata = [

        {
            "document_id": body.document_id,
            "owner_id": body.owner_id,
            "document_name": chunk.documentName,
            "chunk_id": chunk.chunkId,
            "page": chunk.page,
            "text": chunk.text
        }

        for chunk in body.chunks

    ]

    if vectors.shape != (
        len(body.chunks),
        DIMENSION
    ):
        raise HTTPException(
            status_code=500,
            detail="Embedding dimensions do not match FAISS index"
        )

    # -----------------------------------------------------
    # UPDATE FAISS INDEX
    # -----------------------------------------------------

    with data_lock:

        existing_owners = {
            item.get("owner_id")
            for item in metadata
            if item["document_id"] == body.document_id
        }

        if (
            existing_owners
            and existing_owners != {body.owner_id}
        ):
            raise HTTPException(
                status_code=403,
                detail="Document belongs to another account"
            )

        keep_positions = [
            i
            for i, item in enumerate(metadata)
            if item["document_id"] != body.document_id
        ]

        kept_vectors = np.asarray(
            [
                index.reconstruct(i)
                for i in keep_positions
            ],
            dtype="float32"
        ).reshape(-1, DIMENSION)

        kept_metadata = [
            metadata[i]
            for i in keep_positions
        ]

        replacement = faiss.IndexFlatIP(DIMENSION)

        if len(kept_vectors):
            replacement.add(kept_vectors)

        replacement.add(vectors)

        index = replacement

        metadata = kept_metadata + new_metadata

        remove_cached_document(
            body.document_id
        )

        cache_document(
            body.document_id,
            new_metadata,
            vectors
        )

        persist()

        count = index.ntotal

    print(
        f"[VECTOR] Ingest document={body.document_id} "
        f"chunks={len(body.chunks)} "
        f"embedding={embed_ms:.2f} ms "
        f"total_vectors={count}",
        flush=True
    )

    return {
        "ok": True,
        "document_id": body.document_id,
        "ingested": len(body.chunks),
        "indexed_vectors": count,
        "embedding_ms": round(embed_ms, 2)
    }


# ---------------------------------------------------------
# DOCUMENT SEARCH / RAG RETRIEVAL
# ---------------------------------------------------------

@app.post("/search")
def search(
    body: Search,
    x_service_token: Optional[str] = Header(
        None,
        alias="X-Service-Token"
    )
):

    auth(x_service_token)

    query = body.query.strip()

    if not query:
        raise HTTPException(
            status_code=400,
            detail="Query cannot be empty"
        )

    query_terms = tokenize(query)

    requested_ids = set(body.document_ids)

    started = time.perf_counter()

    # -----------------------------------------------------
    # SELECT DOCUMENTS AND KEYWORD MATCHES
    # -----------------------------------------------------

    with data_lock:

        if requested_ids:

            selected_ids = [
                doc_id
                for doc_id in requested_ids
                if (
                    doc_id in document_indexes
                    and any(
                        item.get("document_id") == doc_id
                        and item.get("owner_id") == body.owner_id
                        for item in metadata
                    )
                )
            ]

        else:

            selected_ids = list({
                item["document_id"]
                for item in metadata
                if item.get("owner_id") == body.owner_id
            })

        selected = [

            (
                doc_id,
                document_indexes[doc_id],
                chunks_by_document[doc_id],
                document_terms[doc_id]
            )

            for doc_id in selected_ids

        ]

        lexical_hits: Dict[str, Set[int]] = defaultdict(set)

        for term in query_terms:

            postings = term_postings.get(
                term,
                {}
            )

            for doc_id, local_indexes in postings.items():

                if doc_id in selected_ids:
                    lexical_hits[doc_id].update(local_indexes)

    snapshot_ms = (
        time.perf_counter() - started
    ) * 1000

    if not selected:

        print(
            f"[RETRIEVAL] No indexed documents. "
            f"query={query!r}",
            flush=True
        )

        return {
            "results": [],
            "diagnostics": {
                "reason": "No selected documents are indexed",
                "query_terms": sorted(query_terms),
                "selected_documents": 0,
                "candidates_evaluated": 0,
                "returned": 0,
                "timings_ms": {
                    "index_snapshot": round(snapshot_ms, 2),
                    "query_embedding": 0,
                    "faiss_search": 0,
                    "chunk_processing": 0,
                    "total": round(snapshot_ms, 2)
                }
            }
        }

    # -----------------------------------------------------
    # QUERY EMBEDDING USING GEMINI
    # -----------------------------------------------------

    embed_started = time.perf_counter()

    try:

        with embedding_lock:

            query_vector = embed_texts([query])

    except RuntimeError as exc:

        raise HTTPException(
            status_code=502,
            detail=str(exc)
        )

    embedding_ms = (
        time.perf_counter() - embed_started
    ) * 1000

    # -----------------------------------------------------
    # FAISS SEMANTIC SEARCH
    # -----------------------------------------------------

    faiss_started = time.perf_counter()

    semantic_scores: Dict[
        Tuple[str, int],
        float
    ] = {}

    for doc_id, doc_index, chunks, _ in selected:

        if not doc_index.ntotal:
            continue

        scores, local_indexes = doc_index.search(
            query_vector,
            min(
                max(body.top_k * 4, 12),
                MAX_SEMANTIC_CANDIDATES,
                doc_index.ntotal
            )
        )

        for score, local_index in zip(
            scores[0],
            local_indexes[0]
        ):

            if local_index >= 0:

                semantic_scores[
                    (doc_id, int(local_index))
                ] = float(score)

    faiss_ms = (
        time.perf_counter() - faiss_started
    ) * 1000

    # -----------------------------------------------------
    # COMBINE SEMANTIC AND KEYWORD CANDIDATES
    # -----------------------------------------------------

    process_started = time.perf_counter()

    candidates = set(
        semantic_scores.keys()
    )

    for doc_id, local_indexes in lexical_hits.items():

        for local_index in local_indexes:
            candidates.add(
                (doc_id, local_index)
            )

    chunk_lookup = {
        doc_id: (chunks, terms)
        for doc_id, _, chunks, terms in selected
    }

    selected_id_set = set(selected_ids)

    total_selected_chunks = sum(
        len(chunks)
        for _, _, chunks, _ in selected
    )

    document_frequency = {
        term: sum(
            len(local_indexes)
            for doc_id, local_indexes
            in term_postings.get(term, {}).items()
            if doc_id in selected_id_set
        )
        for term in query_terms
    }

    term_weights = {
        term: 1.0 + math.log1p(
            (
                total_selected_chunks
                - document_frequency[term]
                + 0.5
            )
            / (
                document_frequency[term]
                + 0.5
            )
        )
        for term in query_terms
    }

    total_query_weight = (
        sum(term_weights.values()) or 1.0
    )

    normalized_query_tokens = [
        normalize_token(token.lower())
        for token in TOKEN_RE.findall(query)
        if token.lower() not in STOP_WORDS
    ]

    normalized_query_phrase = " ".join(
        normalized_query_tokens
    )

    evaluated = []
    rejected = []

    short_query = len(query_terms) <= 2

    semantic_threshold = (
        max(
            RELEVANCE_THRESHOLD,
            SHORT_QUERY_THRESHOLD
        )
        if short_query
        else RELEVANCE_THRESHOLD
    )

    # -----------------------------------------------------
    # EVALUATE CANDIDATES
    # -----------------------------------------------------

    for doc_id, local_index in candidates:

        chunks, terms_by_chunk = chunk_lookup[doc_id]

        if (
            local_index < 0
            or local_index >= len(chunks)
        ):
            continue

        chunk = chunks[local_index]

        chunk_terms = terms_by_chunk[local_index]

        matching_terms = query_terms.intersection(
            chunk_terms
        )

        coverage = (
            len(matching_terms)
            / max(1, len(query_terms))
        )

        weighted_coverage = sum(
            term_weights[term]
            for term in matching_terms
        ) / total_query_weight

        raw_chunk_tokens = [
            token.lower()
            for token in TOKEN_RE.findall(
                chunk.get("text", "")
            )
        ]

        normalized_chunk_tokens = [
            normalize_token(token)
            for token in raw_chunk_tokens
        ]

        exact_phrase = (
            bool(normalized_query_phrase)
            and normalized_query_phrase
            in " ".join(normalized_chunk_tokens)
        )

        # -------------------------------------------------
        # KEYWORD ACCEPTANCE
        # -------------------------------------------------

        lexical_match = (
            bool(matching_terms)
            and (
                len(query_terms) <= 2
                or coverage >= 0.5
            )
        )

        semantic_score = semantic_scores.get(
            (doc_id, local_index)
        )

        if semantic_score is None:

            semantic_score = float(
                np.dot(
                    query_vector[0],
                    document_indexes[doc_id].reconstruct(
                        local_index
                    )
                )
            )

        accepted = (
            lexical_match
            or semantic_score >= semantic_threshold
        )

        if lexical_match:

            reason = (
                f"Normalized keyword match "
                f"({len(matching_terms)}/{len(query_terms)} concepts)"
            )

        elif accepted:

            reason = (
                f"Semantic score {semantic_score:.4f} "
                f">= {semantic_threshold:.2f}"
            )

        else:

            reason = (
                f"Rejected: semantic score "
                f"{semantic_score:.4f} < "
                f"{semantic_threshold:.2f}"
            )

        combined_score = (
            semantic_score
            + (
                0.45 * weighted_coverage
                if lexical_match
                else 0
            )
            + (
                0.1
                if exact_phrase
                else 0
            )
        )

        entry = {
            **chunk,
            "score": semantic_score,
            "lexical_score": coverage,
            "weighted_lexical_score": weighted_coverage,
            "combined_score": combined_score,
            "match_reason": reason
        }

        evaluated.append(entry)

        if not accepted:
            rejected.append(entry)

    # -----------------------------------------------------
    # SORT RESULTS
    # -----------------------------------------------------

    accepted_results = sorted(
        (
            entry
            for entry in evaluated
            if not entry["match_reason"].startswith(
                "Rejected:"
            )
        ),
        key=lambda entry: entry["combined_score"],
        reverse=True
    )[:body.top_k]

    processing_ms = (
        time.perf_counter() - process_started
    ) * 1000

    total_ms = (
        time.perf_counter() - started
    ) * 1000

    # -----------------------------------------------------
    # PERFORMANCE LOGS
    # -----------------------------------------------------

    timings = {
        "index_snapshot": round(snapshot_ms, 2),
        "query_embedding": round(embedding_ms, 2),
        "faiss_search": round(faiss_ms, 2),
        "chunk_processing": round(processing_ms, 2),
        "total": round(total_ms, 2)
    }

    print(
        "\n[PERFORMANCE] VECTOR SEARCH",
        flush=True
    )

    print(
        f"Query: {query!r}",
        flush=True
    )

    print(
        f"Normalized query terms: {sorted(query_terms)}",
        flush=True
    )

    print(
        f"Selected documents: {len(selected)}",
        flush=True
    )

    print(
        f"Candidates evaluated: {len(evaluated)}",
        flush=True
    )

    print(
        f"Accepted results: {len(accepted_results)}",
        flush=True
    )

    print(
        f"Rejected results: {len(rejected)}",
        flush=True
    )

    print(
        f"Query embedding: {embedding_ms:.2f} ms",
        flush=True
    )

    print(
        f"FAISS search: {faiss_ms:.2f} ms",
        flush=True
    )

    print(
        f"Chunk processing: {processing_ms:.2f} ms",
        flush=True
    )

    print(
        f"Total vector search: {total_ms:.2f} ms",
        flush=True
    )

    # -----------------------------------------------------
    # ACCEPTED RESULT DETAILS
    # -----------------------------------------------------

    for item in accepted_results:

        print(
            f"[RETRIEVAL] ACCEPT "
            f"doc={item['document_name']!r} "
            f"id={item['document_id']} "
            f"page={item.get('page')} "
            f"cosine={item['score']:.4f} "
            f"lexical={item['lexical_score']:.2f} "
            f"reason={item['match_reason']}; "
            f"text={diagnostic_snippet(item['text'], query_terms)!r}",
            flush=True
        )

    # -----------------------------------------------------
    # REJECTED RESULT DETAILS
    # -----------------------------------------------------

    for item in rejected:

        print(
            f"[RETRIEVAL] REJECT "
            f"doc={item['document_name']!r} "
            f"id={item['document_id']} "
            f"page={item.get('page')} "
            f"cosine={item['score']:.4f} "
            f"lexical={item['lexical_score']:.2f} "
            f"reason={item['match_reason']}; "
            f"text={diagnostic_snippet(item['text'], query_terms)!r}",
            flush=True
        )

    # -----------------------------------------------------
    # RESPONSE
    # -----------------------------------------------------

    return {
        "results": accepted_results,
        "diagnostics": {
            "query_terms": sorted(query_terms),
            "embedding_dimensions": int(
                query_vector.shape[1]
            ),
            "semantic_threshold": semantic_threshold,
            "selected_documents": len(selected),
            "candidates_evaluated": len(evaluated),
            "rejected_count": len(rejected),
            "returned": len(accepted_results),
            "timings_ms": timings
        }
    }


# ---------------------------------------------------------
# GET DOCUMENT CHUNKS
# ---------------------------------------------------------

@app.get("/documents/{document_id}/chunks")
def document_chunks(
    document_id: str,
    owner_id: str,
    x_service_token: Optional[str] = Header(
        None,
        alias="X-Service-Token"
    )
):

    auth(x_service_token)

    with data_lock:

        owned_chunks = [
            item
            for item in chunks_by_document.get(
                document_id,
                []
            )
            if item.get("owner_id") == owner_id
        ]

        if not owned_chunks:
            raise HTTPException(
                status_code=404,
                detail="Document not found"
            )

        chunks = [
            chunk.copy()
            for chunk in owned_chunks
        ]

    return {
        "document_id": document_id,
        "chunks": chunks,
        "total_chunks": len(chunks)
    }


# ---------------------------------------------------------
# DELETE DOCUMENT
# ---------------------------------------------------------

@app.delete("/documents/{document_id}")
def delete(
    document_id: str,
    owner_id: str,
    x_service_token: Optional[str] = Header(
        None,
        alias="X-Service-Token"
    )
):

    global index, metadata

    auth(x_service_token)

    with data_lock:

        if not any(
            item.get("document_id") == document_id
            and item.get("owner_id") == owner_id
            for item in metadata
        ):
            raise HTTPException(
                status_code=404,
                detail="Document not found"
            )

        keep_positions = [
            i
            for i, item in enumerate(metadata)
            if not (
                item["document_id"] == document_id
                and item.get("owner_id") == owner_id
            )
        ]

        removed = len(metadata) - len(keep_positions)

        kept_vectors = np.asarray(
            [
                index.reconstruct(i)
                for i in keep_positions
            ],
            dtype="float32"
        ).reshape(-1, DIMENSION)

        replacement = faiss.IndexFlatIP(DIMENSION)

        if len(kept_vectors):
            replacement.add(kept_vectors)

        index = replacement

        metadata = [
            metadata[i]
            for i in keep_positions
        ]

        remove_cached_document(document_id)

        persist()

    print(
        f"[VECTOR] Deleted document={document_id} "
        f"vectors_removed={removed} "
        f"remaining_vectors={index.ntotal}",
        flush=True
    )

    return {
        "ok": True,
        "deleted_document_id": document_id,
        "deleted_vectors": removed,
        "remaining_vectors": index.ntotal
    }
