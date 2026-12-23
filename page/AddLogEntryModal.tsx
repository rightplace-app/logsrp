import { useState, useEffect, useMemo } from "react";
import {
  Modal,
  Button,
  Checkbox,
  Input,
  Label,
  SearchInput,
  SegmentedToggle,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@rightplace/ui";
import { FolderOpen, Globe, Loader2, Play, Plus, X } from "lucide-react";
import { pathBasename, pathDirname } from "./compat/pathUtils.js";
import { groupLogFiles, isAbsoluteLogPath, type DiscoveredLogSource } from "./lib/log-file-list.js";
import { updateConfig } from "./lib/logs-config.js";
import { useAppletCtx } from "./compat/appletCtx.js";

// ── Types ──────────────────────────────────────────────────────────────

export interface LogEntry {
  id: string;
  label: string;
  /** "wordpress" entries are no longer added here; saved ones keep working. */
  source: "local" | "api" | "wordpress";
  filePath?: string;
  url?: string;
  authType?: string;
  headerName?: string;
  pollIntervalSec?: number;
  // WordPress-specific
  wpResourceId?: string;
  wpLogPath?: string;
}

interface ApiDraft {
  url: string;
  authType: "none" | "api_key" | "basic";
  headerName: string;
  apiKey: string;
  username: string;
  password: string;
  pollInterval: string;
}

interface StagedEndpoint {
  entry: LogEntry;
  credential?: { authType: "api_key" | "basic"; secret: string };
}

interface AddLogEntryModalProps {
  open: boolean;
  onClose: () => void;
  resourceId: string;
  existingEntries: LogEntry[];
  onEntriesAdded: (entries: LogEntry[]) => void;
}

const EMPTY_DRAFT: ApiDraft = {
  url: "",
  authType: "none",
  headerName: "",
  apiKey: "",
  username: "",
  password: "",
  pollInterval: "30",
};

function stageEndpoint(draft: ApiDraft): StagedEndpoint | null {
  const url = draft.url.trim();
  if (!url) return null;
  const entry: LogEntry = {
    id: crypto.randomUUID(),
    label: url,
    source: "api",
    url,
    authType: draft.authType === "none" ? undefined : draft.authType,
    headerName: draft.authType === "api_key" ? draft.headerName.trim() || undefined : undefined,
    pollIntervalSec: parseInt(draft.pollInterval, 10) || 30,
  };
  if (draft.authType === "api_key" && draft.apiKey.trim()) {
    return { entry, credential: { authType: "api_key", secret: draft.apiKey.trim() } };
  }
  if (draft.authType === "basic" && (draft.username.trim() || draft.password.trim())) {
    return {
      entry,
      credential: {
        authType: "basic",
        secret: JSON.stringify({ username: draft.username.trim(), password: draft.password.trim() }),
      },
    };
  }
  return { entry };
}

// ── Component ──────────────────────────────────────────────────────────

export default function AddLogEntryModal({
  open,
  onClose,
  resourceId,
  existingEntries,
  onEntriesAdded,
}: AddLogEntryModalProps) {
  const appletCtx = useAppletCtx();
  const [source, setSource] = useState<"local" | "api">("local");

  // Files
  const [discovered, setDiscovered] = useState<DiscoveredLogSource[]>([]);
  const [scanning, setScanning] = useState(false);
  const [chosenPaths, setChosenPaths] = useState<string[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");

  // Endpoints
  const [draft, setDraft] = useState<ApiDraft>(EMPTY_DRAFT);
  const [staged, setStaged] = useState<StagedEndpoint[]>([]);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patchDraft = (patch: Partial<ApiDraft>) => setDraft((prev) => ({ ...prev, ...patch }));

  // ── Discovery ──────────────────────────────────────────────────────

  useEffect(() => {
    if (!open) return;

    setSource("local");
    setChosenPaths([]);
    setSelectedPaths(new Set());
    setQuery("");
    setDraft(EMPTY_DRAFT);
    setStaged([]);
    setTestResult(null);
    setTesting(false);
    setSubmitting(false);
    setError(null);

    let cancelled = false;
    setScanning(true);
    (appletCtx.sdk.logFiles?.discover() ?? Promise.resolve([]))
      .then((rows) => {
        if (!cancelled) setDiscovered(rows as unknown as DiscoveredLogSource[]);
      })
      .catch((err) => {
        console.error("[logs] Discovery failed:", err);
        if (!cancelled) setDiscovered([]);
      })
      .finally(() => {
        if (!cancelled) setScanning(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, appletCtx]);

  // ── Files ──────────────────────────────────────────────────────────

  const existingPaths = useMemo(
    () => new Set(existingEntries.flatMap((e) => (e.filePath ? [e.filePath] : []))),
    [existingEntries],
  );

  const groups = useMemo(
    () => groupLogFiles(discovered, chosenPaths, query),
    [discovered, chosenPaths, query],
  );

  const typedPath = query.trim();
  const canAddTypedPath =
    isAbsoluteLogPath(typedPath) && !groups.some((g) => g.paths.includes(typedPath));

  const togglePath = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  const choosePath = (path: string) => {
    if (!discovered.some((s) => s.paths.includes(path))) {
      setChosenPaths((prev) => (prev.includes(path) ? prev : [...prev, path]));
    }
    if (!existingPaths.has(path)) setSelectedPaths((prev) => new Set(prev).add(path));
    setQuery("");
  };

  const handleBrowse = async () => {
    try {
      const selected = await appletCtx.sdk.dialog?.openFile({
        multiple: false,
        filters: [
          { name: "Log files", extensions: ["log", "txt", "out"] },
          { name: "All files", extensions: ["*"] },
        ],
      });
      if (typeof selected === "string") choosePath(selected);
    } catch (err) {
      setError(String(err));
    }
  };

  // ── Endpoints ──────────────────────────────────────────────────────

  const handleAddAnother = () => {
    const next = stageEndpoint(draft);
    if (!next) return;
    setStaged((prev) => [...prev, next]);
    setDraft(EMPTY_DRAFT);
    setTestResult(null);
  };

  const handleTest = async () => {
    const url = draft.url.trim();
    if (!url) return;

    setTesting(true);
    setTestResult(null);

    try {
      const headers: Record<string, string> = {};
      if (draft.authType === "api_key" && draft.apiKey.trim()) {
        headers[draft.headerName.trim() || "Authorization"] = draft.apiKey.trim();
      } else if (draft.authType === "basic" && draft.username.trim()) {
        headers["Authorization"] = `Basic ${btoa(`${draft.username.trim()}:${draft.password}`)}`;
      }

      // The page itself may not reach other hosts; Core sends the request, as its log stream does.
      const http = appletCtx.sdk.http;
      if (!http) throw new Error("This version of RightPlace can't test endpoints");
      const response = (await http.request(url, { method: "GET", headers, responseType: "text" })) as {
        status: number;
        body: unknown;
      };
      const text = typeof response.body === "string" ? response.body : JSON.stringify(response.body);
      let body = text;
      try {
        body = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Plain text
      }
      const preview = body.length > 2000 ? `${body.slice(0, 2000)}\n...(truncated)` : body;
      setTestResult(`Status ${response.status}\n\n${preview}`);
    } catch (err) {
      setTestResult(`Error: ${String(err)}`);
    } finally {
      setTesting(false);
    }
  };

  // ── Submit ─────────────────────────────────────────────────────────

  // The endpoint still in the form counts too: no separate "add to list" step.
  const totalToAdd = selectedPaths.size + staged.length + (draft.url.trim() ? 1 : 0);

  const handleSubmit = async () => {
    if (totalToAdd === 0) return;
    setSubmitting(true);
    setError(null);

    try {
      const pending = stageEndpoint(draft);
      const endpoints = pending ? [...staged, pending] : staged;

      // Kept where Core's log stream reads it: logs:<resourceId>:<entryId>.
      for (const { entry, credential } of endpoints) {
        if (!credential) continue;
        await appletCtx.sdk.logFiles?.setSecret({
          entryId: entry.id,
          authType: credential.authType,
          label: entry.label,
          endpoint: entry.url || "",
          secret: credential.secret,
        });
      }

      const newEntries: LogEntry[] = [
        ...Array.from(selectedPaths, (path) => ({
          id: crypto.randomUUID(),
          label: pathBasename(path, path),
          source: "local" as const,
          filePath: path,
        })),
        ...endpoints.map(({ entry }) => entry),
      ];

      await updateConfig(appletCtx, resourceId, () => ({ entries: [...existingEntries, ...newEntries] }));

      onEntriesAdded(newEntries);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (!submitting) onClose();
  };

  // ── Render ─────────────────────────────────────────────────────────

  return (
    <Modal open={open} onClose={handleClose} maxWidth={600} height="min(580px, 90dvh)" className="overflow-hidden" aria-label="Add logs">
      <div className="modal-add-log-entry flex h-full flex-col">
        <Modal.Header className="modal-add-log-entry__header shrink-0">Add logs</Modal.Header>

        <Modal.Body className="modal-add-log-entry__body flex min-h-0 flex-1 flex-col gap-3 space-y-0 pt-4">
          <SegmentedToggle<"local" | "api">
            full
            size="md"
            value={source}
            onChange={setSource}
            options={[
              { value: "local", label: "Files" },
              { value: "api", label: "API endpoint" },
            ]}
            className="modal-add-log-entry__source shrink-0"
            aria-label="Log source"
          />

          {source === "local" ? (
            <>
              <div className="modal-add-log-entry__file-bar flex shrink-0 items-center gap-2">
                <SearchInput
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onClear={() => setQuery("")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canAddTypedPath) choosePath(typedPath);
                  }}
                  placeholder="Search, or paste a file path"
                  className="pl-8"
                  containerClassName="modal-add-log-entry__file-search min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleBrowse()}
                  className="modal-add-log-entry__browse-btn h-auto shrink-0 self-stretch px-3"
                >
                  <FolderOpen size={14} />
                  Browse
                </Button>
              </div>

              <div className="modal-add-log-entry__file-list min-h-0 flex-1 overflow-y-auto rounded-lg border border-border/60 p-1.5">
                {canAddTypedPath && (
                  <button
                    type="button"
                    onClick={() => choosePath(typedPath)}
                    className="modal-add-log-entry__file-typed flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-accent/50"
                  >
                    <Plus size={16} className="shrink-0" />
                    <span className="min-w-0 break-all">Add {typedPath}</span>
                  </button>
                )}

                {groups.map((group) => (
                  <div key={group.label} className="modal-add-log-entry__file-group pb-1.5">
                    <div className="modal-add-log-entry__file-group-label px-2 pb-0.5 pt-1.5 font-medium opacity-70">
                      {group.label}
                    </div>
                    {group.paths.map((path) => {
                      const added = existingPaths.has(path);
                      return (
                        <label
                          key={path}
                          title={path}
                          data-rp-id={path}
                          data-rp-type="logs.file"
                          data-rp-label={pathBasename(path, path)}
                          data-rp-source={resourceId}
                          className={`modal-add-log-entry__file-row flex items-center gap-2.5 rounded-md px-2 py-1 leading-snug ${
                            added ? "opacity-70" : "cursor-pointer hover:bg-accent/50"
                          }`}
                        >
                          <Checkbox
                            checked={added || selectedPaths.has(path)}
                            disabled={added}
                            onCheckedChange={() => togglePath(path)}
                            aria-label={path}
                          />
                          <span className="modal-add-log-entry__file-text min-w-0 flex-1">
                            <span className="modal-add-log-entry__file-name block truncate">
                              {pathBasename(path, path)}
                            </span>
                            <span className="modal-add-log-entry__file-folder block truncate opacity-70">
                              {pathDirname(path)}
                            </span>
                          </span>
                          {added && <span className="modal-add-log-entry__file-added shrink-0">Added</span>}
                        </label>
                      );
                    })}
                  </div>
                ))}

                {groups.length === 0 && !canAddTypedPath && (
                  <div className="modal-add-log-entry__file-empty flex h-full items-center justify-center gap-2 opacity-70">
                    {scanning ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Looking for log files...
                      </>
                    ) : typedPath ? (
                      "No matching log files"
                    ) : (
                      "No log files found. Browse to choose one."
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="modal-add-log-entry__api -mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1 pb-1">
              {staged.length > 0 && (
                <div className="modal-add-log-entry__staged space-y-1">
                  {staged.map(({ entry }) => (
                    <div
                      key={entry.id}
                      data-rp-id={entry.id}
                      data-rp-type="logs.endpoint"
                      data-rp-label={entry.label}
                      data-rp-source={resourceId}
                      className="modal-add-log-entry__staged-row flex items-center gap-2.5 rounded-md bg-muted/50 px-2.5 py-1.5"
                    >
                      <Globe size={14} className="shrink-0 opacity-70" />
                      <span className="min-w-0 flex-1 truncate" title={entry.label}>
                        {entry.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => setStaged((prev) => prev.filter((s) => s.entry.id !== entry.id))}
                        className="modal-add-log-entry__staged-remove shrink-0 cursor-pointer rounded p-0.5 hover:bg-destructive/10"
                        aria-label={`Remove ${entry.label}`}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="modal-add-log-entry__api-url space-y-1.5">
                <Label>URL</Label>
                <div className="flex items-center gap-2">
                  <Input
                    value={draft.url}
                    onChange={(e) => patchDraft({ url: e.target.value })}
                    placeholder="https://api.example.com/logs"
                    className="min-w-0 flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleTest()}
                    disabled={!draft.url.trim() || testing}
                    className="modal-add-log-entry__api-test-btn h-auto shrink-0 self-stretch px-3"
                  >
                    {testing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                    Test
                  </Button>
                </div>
              </div>

              <div className="modal-add-log-entry__api-options grid grid-cols-2 gap-3">
                <div className="modal-add-log-entry__api-auth min-w-0 space-y-1.5">
                  <Label>Authentication</Label>
                  <Select
                    value={draft.authType}
                    onValueChange={(v) => patchDraft({ authType: v as ApiDraft["authType"] })}
                  >
                    <SelectTrigger className="modal-add-log-entry__api-auth-trigger w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      <SelectItem value="api_key">API key</SelectItem>
                      <SelectItem value="basic">Username and password</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="modal-add-log-entry__api-poll min-w-0 space-y-1.5">
                  <Label>Check every (seconds)</Label>
                  <Input
                    inputMode="numeric"
                    value={draft.pollInterval}
                    onChange={(e) => patchDraft({ pollInterval: e.target.value })}
                    placeholder="30"
                  />
                </div>

                {draft.authType === "api_key" && (
                  <>
                    <div className="modal-add-log-entry__api-header min-w-0 space-y-1.5">
                      <Label>Header name</Label>
                      <Input
                        value={draft.headerName}
                        onChange={(e) => patchDraft({ headerName: e.target.value })}
                        placeholder="Authorization"
                      />
                    </div>
                    <div className="modal-add-log-entry__api-key min-w-0 space-y-1.5">
                      <Label>API key</Label>
                      <Input
                        type="password"
                        value={draft.apiKey}
                        onChange={(e) => patchDraft({ apiKey: e.target.value })}
                      />
                    </div>
                  </>
                )}

                {draft.authType === "basic" && (
                  <>
                    <div className="modal-add-log-entry__basic-user min-w-0 space-y-1.5">
                      <Label>Username</Label>
                      <Input
                        value={draft.username}
                        onChange={(e) => patchDraft({ username: e.target.value })}
                      />
                    </div>
                    <div className="modal-add-log-entry__basic-pass min-w-0 space-y-1.5">
                      <Label>Password</Label>
                      <Input
                        type="password"
                        value={draft.password}
                        onChange={(e) => patchDraft({ password: e.target.value })}
                      />
                    </div>
                  </>
                )}
              </div>

              {testResult && (
                <div className="modal-add-log-entry__api-test-result max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border/60 bg-muted/30 p-3 [overflow-wrap:anywhere]">
                  {testResult}
                </div>
              )}

              <Button
                type="button"
                variant="ghost"
                onClick={handleAddAnother}
                disabled={!draft.url.trim()}
                className="modal-add-log-entry__add-another-btn"
              >
                <Plus size={14} />
                Add another endpoint
              </Button>
            </div>
          )}

          {error && (
            <p className="modal-add-log-entry__error shrink-0 rounded-md bg-destructive/10 px-3 py-2 text-destructive">
              {error}
            </p>
          )}
        </Modal.Body>

        <Modal.Footer className="modal-add-log-entry__footer shrink-0">
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={handleClose}
            disabled={submitting}
            className="modal-add-log-entry__cancel-btn flex-1"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="lg"
            onClick={() => void handleSubmit()}
            disabled={totalToAdd === 0 || submitting}
            className="modal-add-log-entry__submit-btn flex-1"
          >
            {submitting && <Loader2 size={14} className="animate-spin" />}
            {submitting
              ? "Adding..."
              : totalToAdd === 0
                ? "Add"
                : `Add ${totalToAdd} ${totalToAdd === 1 ? "log" : "logs"}`}
          </Button>
        </Modal.Footer>
      </div>
    </Modal>
  );
}
