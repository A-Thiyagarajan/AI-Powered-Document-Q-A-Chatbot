import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useAuth } from './auth.jsx';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot, Check, ChevronDown, FileText, FileType2, FileUp, Menu,
  MessageSquare, MessageSquarePlus, Moon, PanelLeftClose,
  PanelLeftOpen, Search, Send, Sun, Trash2, Upload, X,
  Download, Copy, LoaderCircle, Sparkles, Eye, CircleCheck, CircleAlert, RotateCcw,
  Pencil, SlidersHorizontal, Library, ArrowUpRight,
} from 'lucide-react';
import './style.css';

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api', withCredentials: true });
api.interceptors.response.use((response) => response, (error) => {
  if (error.response?.status === 401) window.dispatchEvent(new Event('documind-session-expired'));
  return Promise.reject(error);
});
const formatSize = (bytes = 0) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
const cleanAnswer = (value = '') => value.replace(/\s*\[[^\]]*?\bpages?\s*:?\s*\d+(?:\s*(?:,|and)\s*\d+)*[^\]]*\][.!]?/gi, '').trim();
const cleanStreamAnswer = (value = '') => {
  const cleaned = cleanAnswer(value);
  const openBracket = cleaned.lastIndexOf('[');
  if (openBracket > cleaned.lastIndexOf(']')) return cleaned.slice(0, openBracket).trimEnd();
  return cleaned;
};
const extension = (doc) => (doc?.fileType || doc?.originalName?.split('.').pop() || 'file').toLowerCase();
const dateLabel = (value) => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Date unavailable';
const relativeTime = (value) => {
  if (!value) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
};

function FileGlyph({ type }) {
  const ext = type?.toLowerCase();
  return <span className={`file-glyph ${ext || 'file'}`}><FileType2 size={18} /><i>{ext || 'FILE'}</i></span>;
}

function DownloadButton({ text }) {
  return <button className="message-tool" onClick={() => {
    const href = URL.createObjectURL(new Blob([cleanAnswer(text)], { type: 'text/plain' }));
    const anchor = document.createElement('a'); anchor.href = href; anchor.download = 'documind-answer.txt'; anchor.click();
    URL.revokeObjectURL(href);
  }}><Download size={14} /> Download TXT</button>;
}

export default function App() {
  const { user, signOut, openSignIn } = useAuth();
  const [documents, setDocuments] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [selected, setSelected] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [streamingAnswer, setStreamingAnswer] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dark, setDark] = useState(() => localStorage.getItem('theme') === 'dark');
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [apiOnline, setApiOnline] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [section, setSection] = useState('chat');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('newest');
  const fileInput = useRef(null);
  const messageEnd = useRef(null);
  const requestInFlight = useRef(false);
  const workspaceGeneration = useRef(0);

  const notify = (message) => { setToast(message); window.setTimeout(() => setToast(''), 3200); };
  async function refresh(generation = workspaceGeneration.current) {
    try {
      const [docs, chats, health] = await Promise.all([api.get('/documents'), api.get('/chat/history'), api.get('/health')]);
      if (generation !== workspaceGeneration.current) return;
      setDocuments(docs.data); setConversations(chats.data);
      setApiOnline(Boolean(health.data?.ok));
      setSelected((current) => current.filter((id) => docs.data.some((doc) => doc.documentId === id && doc.processingStatus === 'Indexed')));
    } catch (e) { if (generation !== workspaceGeneration.current) return; setApiOnline(false); setError(e.response?.data?.error || 'Could not connect to the DocuMind API.'); }
  }
  useEffect(() => {
    const generation = ++workspaceGeneration.current;
    setDocuments([]); setConversations([]); setSelected([]); setConversationId(null);
    setMessages([]); setQuestion(''); setSection('chat'); setError('');
    refresh(generation);
  }, [user?.id, user?.guest]);
  useEffect(() => { messageEnd.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, busy]);
  useEffect(() => {
    if (section === 'chat' && selected.length && !messages.length) {
      requestAnimationFrame(() => document.querySelector('.composer-box textarea')?.focus());
    }
  }, [section, selected.length, messages.length]);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; localStorage.setItem('theme', dark ? 'dark' : 'light'); }, [dark]);

  function startNewChat({ keepSelected = false } = {}) {
    setConversationId(null); setMessages([]); setQuestion(''); if (!keepSelected) setSelected([]); setError(''); setSection('chat'); setSidebarOpen(false);
  }
  async function openConversation(id) {
    try {
      const { data } = await api.get(`/chat/history/${id}`);
      setConversationId(id); setMessages(data.messages || []); setSelected(data.selectedDocumentIds || []);
      setSection('chat'); setError(''); setSidebarOpen(false);
    } catch (e) { setError(e.response?.data?.error || 'Could not open this conversation.'); }
  }
  async function uploadFiles(files) {
    if (!files?.length) return;
    setUploading(true); setProgress(0); setError('');
    const payload = new FormData(); [...files].forEach((file) => payload.append('files', file));
    try {
      const { data } = await api.post('/documents/upload', payload, { onUploadProgress: (event) => event.total && setProgress(Math.round(event.loaded * 100 / event.total)) });
      const indexed = data.filter((doc) => doc.documentId && doc.processingStatus === 'Indexed');
      const failed = data.filter((doc) => doc.processingStatus === 'Failed');
      setSelected((ids) => [...new Set([...ids, ...indexed.map((doc) => doc.documentId)])]);
      notify(failed.length ? `${indexed.length} indexed · ${failed.length} failed` : `${indexed.length} document${indexed.length === 1 ? '' : 's'} indexed`);
      if (failed.length) {
        setError(failed.map((doc) => `${doc.originalName || 'Document'}: ${doc.errorMessage || 'Could not process this file.'}`).join(' '));
      }
      await refresh();
    } catch (e) {
      setError(e.response?.data?.error || (e.code === 'ERR_NETWORK'
        ? 'The upload service could not be reached. Check that the backend and vector service are running, then retry.'
        : e.message || 'Upload failed. Please try again.'));
    }
    finally { setUploading(false); setProgress(0); if (fileInput.current) fileInput.current.value = ''; }
  }
  async function ask(value = question, { appendQuestion = true, documentIds = selected, reask = false, questionOccurrence = null, replaceMessageIndex = null } = {}) {
    const prompt = value.trim();
    if (!prompt) { if (reask) setError('Cannot re-ask because the original question text is missing.'); return; }
    if (busy || requestInFlight.current) return;
    if (!documentIds.length) { setError('Select at least one indexed document before asking.'); return; }
    requestInFlight.current = true;
    setError(''); setQuestion('');
    if (appendQuestion) setMessages((items) => [...items, { role: 'user', content: prompt, documentIds: [...documentIds] }]);
    else if (reask && Number.isInteger(replaceMessageIndex)) setMessages((items) => {
      const next = [...items];
      if (next[replaceMessageIndex]?.role === 'assistant') {
        next[replaceMessageIndex] = { ...next[replaceMessageIndex], content: '', sources: [], retrying: true };
      }
      return next;
    });
    setBusy(true); setStreamingAnswer(false);
    try {
      const base = String(api.defaults.baseURL || '/api').replace(/\/$/, '');
      const response = await fetch(`${base}/chat/ask/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        credentials: 'include',
        body: JSON.stringify({ question: prompt, conversationId: conversationId || undefined, documentIds, reask, questionOccurrence }),
      });
      if (!response.ok) {
        if (response.status === 401) window.dispatchEvent(new Event('documind-session-expired'));
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Chat request failed (${response.status}).`);
      }
      if (!response.body) throw new Error('This browser cannot stream the answer.');
      const reader = response.body.getReader(); const decoder = new TextDecoder();
      let buffer = ''; let answer = ''; let assistantStarted = false; let completed = false;
      const consumeEvent = (block) => {
        let eventName = 'message'; const dataLines = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        }
        if (!dataLines.length) return;
        let data;
        try { data = JSON.parse(dataLines.join('\n')); }
        catch { throw new Error('The chat service returned a malformed stream event. Please try again.'); }
        if (eventName === 'error') throw new Error(data.error || 'The answer stream failed.');
        if (eventName === 'reset') {
          answer = ''; assistantStarted = false; setStreamingAnswer(false);
          setMessages((items) => {
            const next = [...items];
            if (Number.isInteger(replaceMessageIndex) && next[replaceMessageIndex]?.role === 'assistant') {
              next[replaceMessageIndex] = { ...next[replaceMessageIndex], content: '', sources: [], retrying: true };
            } else if (next[next.length - 1]?.role === 'assistant') next.pop();
            return next;
          });
        }
        if (eventName === 'token') {
          answer += data.text || '';
          const content = cleanStreamAnswer(answer);
          if (!assistantStarted) {
            assistantStarted = true; setStreamingAnswer(true);
            setMessages((items) => {
              if (Number.isInteger(replaceMessageIndex) && items[replaceMessageIndex]?.role === 'assistant') {
                const next = [...items]; next[replaceMessageIndex] = { ...next[replaceMessageIndex], content, sources: [], retrying: false }; return next;
              }
              return [...items, { role: 'assistant', content }];
            });
          } else {
            setMessages((items) => {
              const next = [...items]; const target = Number.isInteger(replaceMessageIndex) ? replaceMessageIndex : next.length - 1;
              if (next[target]?.role === 'assistant') next[target] = { ...next[target], content };
              return next;
            });
          }
        }
        if (eventName === 'done') {
          completed = true; setConversationId(data.conversationId);
          setMessages((items) => {
            const next = [...items]; const target = Number.isInteger(replaceMessageIndex) ? replaceMessageIndex : next.length - 1;
            if (next[target]?.role === 'assistant') next[target] = { ...next[target], content: cleanAnswer(data.answer || answer), sources: data.sources || [] };
            return next;
          });
          refresh();
        }
      };
      while (true) {
        const { value: chunk, done } = await reader.read();
        buffer += decoder.decode(chunk || new Uint8Array(), { stream: !done }).replace(/\r\n/g, '\n');
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          consumeEvent(block);
        }
        if (done) break;
      }
      if (buffer.trim()) consumeEvent(buffer);
      if (!completed) throw new Error('The answer stream ended before completion.');
    } catch (e) {
      setError(e.response?.data?.error || e.message || 'The answer could not be generated.');
      setMessages((items) => {
        const next = [...items];
        if (reask && Number.isInteger(replaceMessageIndex) && next[replaceMessageIndex]?.role === 'assistant') {
          next[replaceMessageIndex] = { ...next[replaceMessageIndex], content: '', sources: [], retrying: false };
        } else if ((appendQuestion || reask) && next[next.length - 1]?.role === 'assistant') {
          next.pop();
        }
        return next;
      });
    }
    finally { requestInFlight.current = false; setBusy(false); setStreamingAnswer(false); }
  }
  async function summarize(doc) {
    setError(''); setBusy(true); setSelected([doc.documentId]); setSection('chat'); setConversationId(null);
    setMessages([{ role: 'user', content: `Summarize ${doc.originalName}` }]);
    try {
      const { data } = await api.post(`/documents/${doc.documentId}/summarize`);
      setSelected([doc.documentId]);
      setMessages([{ role: 'user', content: `Summarize ${doc.originalName}` }, { role: 'assistant', content: cleanAnswer(data.summary), sources: data.sources || [] }]);
    } catch (e) { setMessages([]); setError(e.response?.data?.error || 'The summary could not be generated.'); }
    finally { setBusy(false); }
  }
  async function removeDocument(doc) {
    try { await api.delete(`/documents/${doc.documentId}`); setSelected((ids) => ids.filter((id) => id !== doc.documentId)); await refresh(); notify('Document removed'); }
    catch (e) { setError(e.response?.data?.error || 'Could not delete this document.'); }
  }
  async function removeConversation(id) {
    try { await api.delete(`/chat/history/${id}`); if (conversationId === id) startNewChat(); await refresh(); notify('Conversation deleted'); }
    catch (e) { setError(e.response?.data?.error || 'Could not delete this conversation.'); }
  }
  async function viewDocument(doc) {
    const previewWindow = window.open('about:blank', '_blank');
    if (!previewWindow) { setError('Allow pop-ups to open the document preview.'); return; }
    previewWindow.opener = null;
    try {
      const { data, headers } = await api.get(`/documents/${encodeURIComponent(doc.documentId)}/file`, { responseType: 'blob' });
      const fallbackType = extension(doc) === 'pdf' ? 'application/pdf' : extension(doc) === 'txt' ? 'text/plain' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      const url = URL.createObjectURL(new Blob([data], { type: headers['content-type'] || fallbackType }));
      previewWindow.location.replace(url);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      previewWindow.close();
      let message = e.response?.data?.error;
      if (!message && e.response?.data instanceof Blob) {
        try { message = JSON.parse(await e.response.data.text()).error; } catch { /* Use the fallback message. */ }
      }
      setError(message || 'Could not open this document. Please refresh the library and try again.');
    }
  }
  async function renameConversation(chat) {
    const title = window.prompt('Rename conversation', chat.conversationTitle);
    if (!title?.trim()) return;
    try { await api.patch(`/chat/history/${chat.conversationId}`, { title: title.trim() }); await refresh(); }
    catch (e) { setError(e.response?.data?.error || 'Could not rename this conversation.'); }
  }
  const filteredDocuments = documents
    .filter((doc) => doc.originalName?.toLowerCase().includes(search.toLowerCase()))
    .filter((doc) => filter === 'all' || extension(doc) === filter)
    .sort((a, b) => sort === 'name' ? a.originalName.localeCompare(b.originalName) : sort === 'oldest' ? new Date(a.uploadDate) - new Date(b.uploadDate) : new Date(b.uploadDate) - new Date(a.uploadDate));

  return <div className={`app-shell ${collapsed ? 'is-collapsed' : ''}`}>
    {sidebarOpen && <button className="drawer-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
    <aside className={`sidebar ${sidebarOpen ? 'drawer-open' : ''}`}>
      <div className="brand-row"><div className="brand-mark"><Bot size={20} /></div><span className="brand-name">documind<span>AI</span></span><button className="quiet-icon collapse-control" onClick={() => setCollapsed((v) => !v)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>{collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button><button className="quiet-icon close-drawer" onClick={() => setSidebarOpen(false)} aria-label="Close navigation"><X size={18} /></button></div>
      <button className="new-chat-button" onClick={startNewChat} aria-label="New chat" title="New chat"><MessageSquarePlus size={17} /><span>New chat</span></button>
      <nav className="primary-nav" aria-label="Main navigation">
        <div className="nav-label">WORKSPACE</div>
        <button className={`nav-item ${section === 'chat' ? 'active' : ''}`} onClick={() => { setSection('chat'); setSidebarOpen(false); }} aria-label="Chat" title="Chat"><MessageSquare size={17} /><span>Chat</span></button>
        <button className={`nav-item ${section === 'documents' ? 'active' : ''}`} onClick={() => { setSection('documents'); setSidebarOpen(false); }} aria-label="Documents" title="Documents"><Library size={17} /><span>Documents</span><span className="nav-count">{documents.length}</span></button>
      </nav>
      <div className="conversation-area"><div className="nav-label history-label">RECENT</div>
        <div className="conversation-list">{conversations.map((chat) => <div key={chat.conversationId} className={`conversation-row ${conversationId === chat.conversationId ? 'active' : ''}`}>
          <button className="conversation-title" onClick={() => openConversation(chat.conversationId)} title={chat.conversationTitle}><MessageSquare size={15} /><span>{chat.conversationTitle || 'New conversation'}<small>{relativeTime(chat.updatedAt)}</small></span></button>
          <div className="conversation-actions"><button aria-label="Rename conversation" title="Rename" onClick={() => renameConversation(chat)}><Pencil size={13} /></button><button aria-label="Delete conversation" title="Delete" onClick={() => removeConversation(chat.conversationId)}><Trash2 size={13} /></button></div>
        </div>)}{!conversations.length && <div className="history-empty"><span className="history-empty-icon"><MessageSquare size={15} /></span><p>Your conversations will show up here.</p></div>}</div>
      </div>
    </aside>

    <main className="main-area"><header className="topbar"><button className="quiet-icon mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Open navigation"><Menu size={19} /></button><div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-slash">/</span><b>{section === 'documents' ? 'Documents' : conversationId ? 'Conversation' : 'New chat'}</b></div><div className="topbar-right"><span className={`connection-indicator ${apiOnline === false ? 'offline' : ''}`}><i /> {apiOnline === null ? 'System: checking' : apiOnline ? 'System: online' : 'System: offline'}</span><button className="top-theme quiet-icon" aria-label="Toggle theme" onClick={() => setDark((v) => !v)}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button><div className="account-chip" title={user.email || 'Guest workspace'}><span className="account-initial">{user.name.slice(0,1).toUpperCase()}</span><span className="account-details"><b>{user.name}</b><small>{user.guest ? 'Browser workspace' : user.email}</small></span></div>{user.guest ? <button className="logout-button" onClick={openSignIn}>Sign in</button> : <button className="logout-button" onClick={async () => { await signOut(); }} title="Log out">Log out</button>}</div></header>
      <div className="page-wrap">
        {error && <div className="error-banner"><CircleAlert size={17} /><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={16} /></button></div>}
        {section === 'documents' ? <section className="library-page">
          <div className="page-heading"><div><div className="eyebrow"><Library size={13} /> KNOWLEDGE LIBRARY</div><h1>Your documents</h1><p>Organize the files you've added to your workspace.</p></div><button className="primary-button" onClick={() => fileInput.current?.click()}><Upload size={16} /> Add documents</button></div>
          <div className="library-toolbar"><div><h2>All files <span>{documents.length}</span></h2><p>Select files to use them in a conversation.</p></div><div className="toolbar-controls"><label className="search-box"><Search size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search your library" /></label><label className="select-box"><SlidersHorizontal size={14} /><select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All types</option><option value="pdf">PDF</option><option value="docx">DOCX</option><option value="txt">TXT</option></select><ChevronDown size={14} /></label><label className="select-box sort-select"><select value={sort} onChange={(e) => setSort(e.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="name">Name</option></select><ChevronDown size={14} /></label></div></div>
          {filteredDocuments.length ? <div className="document-grid">{filteredDocuments.map((doc) => <DocumentCard key={doc.documentId} doc={doc} selected={selected.includes(doc.documentId)} onSelect={() => setSelected((ids) => ids.includes(doc.documentId) ? ids.filter((id) => id !== doc.documentId) : [...ids, doc.documentId])} onView={() => viewDocument(doc)} onSummarize={() => summarize(doc)} onDelete={() => removeDocument(doc)} />)}</div> : <div className="library-empty"><div className="empty-art"><FileUp size={24} /></div><h3>{documents.length ? 'No matching files' : 'Your library is ready'}</h3><p>{documents.length ? 'Try another search or filter.' : 'Upload a document to start building your knowledge library.'}</p><button className="secondary-button" onClick={() => documents.length ? (setSearch(''), setFilter('all')) : fileInput.current?.click()}>{documents.length ? 'Clear filters' : 'Upload your first file'}</button></div>}
          {selected.length > 0 && <div className="selection-bar"><span><CircleCheck size={16} /> {selected.length} selected for chat</span><button onClick={() => startNewChat({ keepSelected: true })}>Start a conversation <ArrowUpRight size={15} /></button><button className="selection-clear" onClick={() => setSelected([])}>Clear</button></div>}
        </section> : <section className="chat-page">
          {!messages.length && !selected.length ? <div className="welcome-screen"><div className="welcome-kicker"><span className="sparkle-icon"><Sparkles size={14} /></span> YOUR AI DOCUMENT ASSISTANT</div><h1>Your Knowledge,<br /><span>Connected.</span></h1><p className="welcome-description">Ask questions across your documents and get thoughtful answers grounded in your files.</p>
            <UploadCard onFiles={uploadFiles} uploading={uploading} progress={progress} />
            <div className="welcome-footnote"><span><Check size={14} /> PDF, DOCX & TXT</span><span><Check size={14} /> Answers grounded in your files</span><span><Check size={14} /> No account required</span></div>
            {documents.length > 0 && <div className="recent-docs"><div className="recent-docs-heading"><span>READY IN YOUR LIBRARY</span><button onClick={() => setSection('documents')}>View all <ArrowUpRight size={13} /></button></div><div className="recent-doc-list">{documents.filter((doc) => doc.processingStatus === 'Indexed').slice(0, 3).map((doc) => <button key={doc.documentId} className={`recent-doc-chip ${selected.includes(doc.documentId) ? 'selected' : ''}`} onClick={() => setSelected((ids) => ids.includes(doc.documentId) ? ids.filter((id) => id !== doc.documentId) : [...ids, doc.documentId])}><FileGlyph type={extension(doc)} /><span>{doc.originalName}</span>{selected.includes(doc.documentId) && <Check size={14} />}</button>)}</div></div>}
          </div> : <>
            <div className="conversation-heading"><div><div className="eyebrow">DOCUMIND CONVERSATION</div><h1>Your conversation</h1><p>Analyzing: {selected.map((id) => documents.find((doc) => doc.documentId === id)?.originalName).filter(Boolean).slice(0, 2).join(', ') || 'Select documents'}{selected.length > 2 ? ` + ${selected.length - 2} more` : ''} <span className="heading-dot">·</span> {selected.length} document{selected.length === 1 ? '' : 's'} in context</p></div><div className="conversation-actions-main">{selected.length > 0 && (() => { const doc = documents.find((item) => item.documentId === selected[0]); return doc && <button className="secondary-button" onClick={() => viewDocument(doc)}><Eye size={14} /> View document</button>; })()}<button className="secondary-button clear-chat" onClick={() => conversationId ? removeConversation(conversationId) : startNewChat()}><Trash2 size={14} /> Clear chat</button></div></div>
            <div className="message-stream">{!messages.length && <div className="empty-chat-prompt"><span><Sparkles size={17} /></span><div><b>Your documents are ready.</b><small>Ask a question below to start your conversation.</small></div></div>}{messages.map((message, index) => <Message key={`${message.role}-${index}`} message={message} selectedDocs={documents.filter((doc) => (message.documentIds || selected).includes(doc.documentId))} notify={notify} onAskAgain={message.role === 'user' ? () => ask(message.content, { documentIds: message.documentIds || selected, appendQuestion: false, reask: true, questionOccurrence: messages.slice(0, index + 1).filter((item) => item.role === 'user' && item.content === message.content).length - 1, replaceMessageIndex: messages[index + 1]?.role === 'assistant' ? index + 1 : null }) : undefined} busy={busy} />)}{busy && !streamingAnswer && <ThinkingCard documents={documents.filter((doc) => selected.includes(doc.documentId))} />}<div ref={messageEnd} /></div>
          </>}
          {(messages.length > 0 || selected.length > 0) && <Composer question={question} setQuestion={setQuestion} send={() => ask()} selected={selected} documents={documents} busy={busy} onFiles={() => fileInput.current?.click()} />}
        </section>}
      </div>
      <input ref={fileInput} className="hidden-input" type="file" multiple accept=".pdf,.docx,.txt" onChange={(e) => uploadFiles(e.target.files)} />
    </main>
    {toast && <div className="toast"><Check size={15} />{toast}</div>}
  </div>;
}

function UploadCard({ onFiles, uploading, progress, compact = false }) {
  const [dragging, setDragging] = useState(false);
  return <div className={`upload-card ${compact ? 'compact-upload' : ''} ${dragging ? 'dragging' : ''}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(e) => { e.preventDefault(); setDragging(false); onFiles(e.dataTransfer.files); }}>
    <div className="upload-icon-wrap"><FileUp size={21} /></div><div className="upload-copy"><b>{uploading ? `Uploading your files · ${progress}%` : 'Drop files here to get started'}</b><span>PDF, DOCX, or TXT · up to 25 MB each</span>{uploading && <div className="progress-track"><i style={{ width: `${progress}%` }} /></div>}</div><span className="upload-or">or</span><button className="browse-button" disabled={uploading} onClick={() => document.querySelector('.hidden-input')?.click()}><Upload size={15} /> Browse files</button>
  </div>;
}

function DocumentCard({ doc, selected, onSelect, onView, onSummarize, onDelete }) {
  const type = extension(doc); const indexed = doc.processingStatus === 'Indexed';
  return <article className={`document-card ${selected ? 'is-selected' : ''}`}>
    <div className="document-card-top"><FileGlyph type={type} /><button className={`select-document ${selected ? 'checked' : ''}`} aria-label={selected ? 'Deselect document' : 'Select document'} disabled={!indexed} onClick={onSelect}>{selected && <Check size={13} />}</button></div>
    <h3 title={doc.originalName}>{doc.originalName}</h3><div className="document-metadata"><span>{formatSize(doc.fileSize)}</span><i /> <span>{dateLabel(doc.uploadDate)}</span></div>
    <div className="document-card-bottom"><span className={`status-pill ${indexed ? 'indexed' : doc.processingStatus === 'Failed' ? 'failed' : 'processing'}`}>{indexed ? <CircleCheck size={12} /> : doc.processingStatus === 'Failed' ? <CircleAlert size={12} /> : <LoaderCircle size={12} />}{doc.processingStatus}</span><span className="page-count">{doc.totalPages ? `${doc.totalPages} pages` : `${doc.totalChunks || 0} sections`}</span></div>
    <div className="document-card-actions"><button disabled={!indexed} onClick={onSummarize}><Sparkles size={14} /> Summarize</button><button onClick={onView} title="Preview document"><Eye size={14} /> Preview</button><button className="delete-document" onClick={onDelete} title="Delete document"><Trash2 size={14} /></button></div>
  </article>;
}

function Message({ message, selectedDocs = [], notify, onAskAgain, busy = false }) {
  const assistant = message.role === 'assistant'; const content = cleanAnswer(message.content || '');
  if (!assistant) return <div className="user-row"><div className="user-message-wrap"><div className="user-question-line"><div className="user-bubble">{content}</div><button className="ask-again-button" type="button" title="Ask again" aria-label="Ask again" disabled={busy} onClick={onAskAgain}>{busy ? <LoaderCircle className="spin" size={15} /> : <RotateCcw size={15} />}</button></div>{/^summarize\b/i.test(content) && selectedDocs[0] && <div className="attached-file-chip"><FileText size={12} />{selectedDocs[0].originalName}<span>{formatSize(selectedDocs[0].fileSize)}</span></div>}</div></div>;
  return <article className="assistant-row"><div className="assistant-avatar"><Bot size={17} /></div><div className="assistant-content"><div className="assistant-label">DOCUMIND <span>·</span> ANSWER</div><div className="markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{ pre: CodeBlock }}>{content}</ReactMarkdown></div><div className="message-tools"><button className="message-tool" onClick={() => navigator.clipboard.writeText(content).then(() => notify('Answer copied'))}><Copy size={14} /> Copy</button><DownloadButton text={content} /></div></div></article>;
}

function CodeBlock({ children }) {
  const code = String(children?.props?.children || '').replace(/\n$/, '');
  return <div className="code-block-wrap"><button className="code-copy-button" type="button" title="Copy code" aria-label="Copy code" onClick={() => navigator.clipboard.writeText(code)}><Copy size={13} /><span>Copy</span></button><pre>{children}</pre></div>;
}

function ThinkingCard({ documents }) {
  return <div className="thinking-card"><div className="thinking-title"><span className="thinking-sparkle"><Sparkles size={15} /></span><b>Thinking through your documents...</b></div><div className="thinking-progress"><i /></div><div className="thinking-caption">Searching {documents.length} selected document{documents.length === 1 ? '' : 's'} · gathering relevant passages</div>{documents.length > 0 && <div className="thinking-doc-list">{documents.map((doc) => <div className="thinking-doc" key={doc.documentId}><span className="thinking-file-icon"><FileText size={17} /></span><span className="thinking-doc-name"><b>{doc.originalName}</b><small>{doc.totalPages ? `${doc.totalPages} pages` : `${doc.totalChunks || 0} sections`} <i /> {formatSize(doc.fileSize)}</small></span><span className="progress-ring" /></div>)}</div>}</div>;
}

function Composer({ question, setQuestion, send, selected, documents, busy, onFiles }) {
  const activeDocs = documents.filter((doc) => selected.includes(doc.documentId));
  return <div className="composer-area"><div className="composer-context"><button className="add-file-action" onClick={onFiles}><Upload size={13} /> Add files</button>{activeDocs.slice(0, 2).map((doc) => <span className="active-file-pill" key={doc.documentId}><FileText size={12} />{doc.originalName} active</span>)}{activeDocs.length > 2 && <span className="more-files-pill">+{activeDocs.length - 2} more</span>}</div><div className="composer-box"><textarea value={question} onChange={(e) => setQuestion(e.target.value)} disabled={busy} placeholder={'Ask anything about your documents... (e.g. "What are the core concepts mentioned?")'} rows={1} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} /><button className="send-button" disabled={!question.trim() || busy || !selected.length} onClick={send} aria-label="Send message">{busy ? <LoaderCircle className="spin" size={17} /> : <Send size={17} />}</button></div><div className="composer-hint">Press <kbd>Enter</kbd> to send, <kbd>Shift + Enter</kbd> for a new line <span>·</span> Powered by Documind AI</div></div>;
}
