import { useState, useEffect, useCallback } from "react";
import { hostInvoke, hostDialogOpen } from "@rightplace/applet-host-compat/host-invoke";
import {
  Modal,
  Button,
  Input,
  Label,
  Badge,
  FilePathInput,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@rightplace/ui";
import {
  ScrollText,
  Check,
  Plus,
  X,
  Loader2,
  Play,
  Globe,
  Unplug,
  FileWarning,
  CircleCheck,
  GalleryVerticalEnd,
} from "lucide-react";
import { pathBasename } from "@/lib/pathUtils";
import { invokeWordPressApi } from "./lib/wpApi.js";
import { useAppletCtx } from "@rightplace/applet-host-compat/compat/appletCtx";

// ── Types ──────────────────────────────────────────────────────────────

export interface LogEntry {
  id: string;
  label: string;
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

interface DiscoveredLogSource {
  label: string;
  icon: string;
  paths: string[];
}

interface StagedEntry extends LogEntry {
  _credential?: {
    authType: string;
    headerName?: string;
    apiKey?: string;
    username?: string;
    password?: string;
  };
}

interface WpResource {
  id: string;
  name: string;
  resourceType: string;
  configJson: string;
}

interface DetectedLogPath {
  path: string;
  source: string;
  exists: boolean;
  readable: boolean;
  sizeFormatted?: string;
  modified?: string;
}

interface AddLogEntryModalProps {
  open: boolean;
  onClose: () => void;
  resourceId: string;
  existingEntries: LogEntry[];
  onEntriesAdded: (entries: LogEntry[]) => void;
  /** When set, locks modal to WordPress-only mode for this resource */
  wpResourceId?: string;
  wpResourceName?: string;
}

// ── Component ──────────────────────────────────────────────────────────

export default function AddLogEntryModal({
  open,
  onClose,
  resourceId,
  existingEntries,
  onEntriesAdded,
  wpResourceId,
  wpResourceName,
}: AddLogEntryModalProps) {
  const appletCtx = useAppletCtx();
  const wpOnly = !!wpResourceId;
  // Discovery state
  const [discovered, setDiscovered] = useState<DiscoveredLogSource[]>([]);
  const [scanning, setScanning] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  // Manual entry state
  const [manualSource, setManualSource] = useState<"local" | "api" | "wordpress">("local");
  const [localPath, setLocalPath] = useState("");
  const [apiUrl, setApiUrl] = useState("");
  const [apiAuthType, setApiAuthType] = useState("none");
  const [apiHeaderName, setApiHeaderName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiUsername, setApiUsername] = useState("");
  const [apiPassword, setApiPassword] = useState("");
  const [apiPollInterval, setApiPollInterval] = useState("30");

  // API test console state
  const [apiTestResult, setApiTestResult] = useState<string | null>(null);
  const [apiTesting, setApiTesting] = useState(false);

  // WordPress state
  const [wpResources, setWpResources] = useState<WpResource[]>([]);
  const [wpLoadingResources, setWpLoadingResources] = useState(false);
  const [wpSelectedResourceId, setWpSelectedResourceId] = useState("");
  const [wpLogPath, setWpLogPath] = useState("");
  const [wpPollInterval, setWpPollInterval] = useState("5");
  const [wpDetectedPaths, setWpDetectedPaths] = useState<DetectedLogPath[]>([]);
  const [wpDetecting, setWpDetecting] = useState(false);
  const [wpShowAllPaths, setWpShowAllPaths] = useState(false);
  const [wpProjectName, setWpProjectName] = useState("");
  const [wpSiteUrl, setWpSiteUrl] = useState("");

  // Staged entries
  const [stagedEntries, setStagedEntries] = useState<StagedEntry[]>([]);

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Build a set of already-added paths for quick lookup
  const existingPaths = new Set(
    existingEntries.filter((e) => e.filePath).map((e) => e.filePath!),
  );

  // ── Discovery ──────────────────────────────────────────────────────

  useEffect(() => {
    if (!open) return;

    // Reset state on open
    setSelectedPaths(new Set());
    setStagedEntries([]);
    setLocalPath("");
    setApiUrl("");
    setApiAuthType("none");
    setApiHeaderName("");
    setApiKey("");
    setApiUsername("");
    setApiPassword("");
    setApiPollInterval("30");
    setManualSource(wpOnly ? "wordpress" : "local");
    setError(null);
    setSubmitting(false);
    setApiTestResult(null);
    setApiTesting(false);
    setWpResources(wpOnly ? [{ id: wpResourceId!, name: wpResourceName!, resourceType: "wordpress", configJson: "{}" }] : []);
    setWpLoadingResources(false);
    setWpSelectedResourceId(wpOnly ? wpResourceId! : "");
    setWpLogPath("");
    setWpPollInterval("5");
    setWpDetectedPaths([]);
    setWpDetecting(false);
    setWpShowAllPaths(false);
    setWpProjectName("");
    setWpSiteUrl("");

    // Scan for log sources
    let cancelled = false;
    setScanning(true);
    hostInvoke<DiscoveredLogSource[]>("cmd_discover_log_sources")
      .then((sources) => {
        if (!cancelled) setDiscovered(sources);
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
  }, [open]);

  // ── Load WP resources when WordPress tab is activated ──────────────

  useEffect(() => {
    if (!open || manualSource !== "wordpress" || wpResources.length > 0) return;

    let cancelled = false;
    setWpLoadingResources(true);

    // Get the project ID for this log resource, then list WP resources in same project
    (async () => {
      try {
        const logResource = await hostInvoke<{ projectId: string } | null>("cmd_get_resource", { id: resourceId });
        if (cancelled || !logResource) return;

        const resources = await hostInvoke<WpResource[]>("cmd_list_resources", { projectId: logResource.projectId });
        if (cancelled) return;

        const wpRes = resources.filter((r) => r.resourceType === "wordpress");
        setWpResources(wpRes);
      } catch (err) {
        console.error("[logs] Failed to load WP resources:", err);
      } finally {
        if (!cancelled) setWpLoadingResources(false);
      }
    })();

    return () => { cancelled = true; };
  }, [open, manualSource, resourceId, wpResources.length]);

  // ── Detect WP log paths when a WP resource is selected ─────────────

  useEffect(() => {
    if (!open || !wpSelectedResourceId) return;

    let cancelled = false;
    setWpDetecting(true);
    setWpDetectedPaths([]);

    invokeWordPressApi<{ result: { detected: DetectedLogPath[]; recommended: string | null } }>(appletCtx, {
      resourceId: wpSelectedResourceId,
      func: "detectLogPath",
      params: {},
    })
      .then((resp) => {
        if (cancelled) return;
        const data = resp.result ?? (resp as any);
        setWpDetectedPaths(data.detected || []);
        if (data.recommended && !wpLogPath) {
          setWpLogPath(data.recommended);
        }
      })
      .catch((err) => {
        console.error("[logs] WP log detection failed:", err);
      })
      .finally(() => {
        if (!cancelled) setWpDetecting(false);
      });

    return () => { cancelled = true; };
  }, [open, wpSelectedResourceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Load WP log settings defaults when selecting a WP resource ─────

  useEffect(() => {
    if (!wpSelectedResourceId) return;

    const wpRes = wpResources.find((r) => r.id === wpSelectedResourceId);
    if (!wpRes) return;

    try {
      const config = JSON.parse(wpRes.configJson);
      if (config.logSettings?.pollIntervalSec) {
        setWpPollInterval(String(config.logSettings.pollIntervalSec));
      }
      if (config.logSettings?.defaultLogPath && !wpLogPath) {
        setWpLogPath(config.logSettings.defaultLogPath);
      }
    } catch { /* ignore */ }
  }, [wpSelectedResourceId, wpResources]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Fetch project name for wpOnly context ──────────────────────────

  useEffect(() => {
    if (!open || !wpOnly || !wpResourceId) return;

    let cancelled = false;
    hostInvoke<{ projectId: string; configJson: string } | null>("cmd_get_resource", { id: wpResourceId })
      .then(async (res) => {
        if (cancelled || !res) return;

        // Extract site URL from WP resource config
        try {
          const cfg = JSON.parse(res.configJson);
          const url = (cfg.hostProtocol || "https://") + (cfg.hostUrl || "");
          if (cfg.hostUrl) setWpSiteUrl(url);
        } catch {}

        const projects = await hostInvoke<{ id: string; name: string }[]>("cmd_list_projects");
        if (cancelled) return;
        const proj = projects.find((p) => p.id === res.projectId);
        if (proj) setWpProjectName(proj.name);
      })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [open, wpOnly, wpResourceId]);

  // ── Path toggle ────────────────────────────────────────────────────

  const togglePath = useCallback((path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  // ── Stage manual entry ─────────────────────────────────────────────

  const handleAddManualEntry = useCallback(() => {
    if (manualSource === "local") {
      const trimmed = localPath.trim();
      if (!trimmed) return;

      const entry: StagedEntry = {
        id: crypto.randomUUID(),
        label: pathBasename(trimmed, trimmed),
        source: "local",
        filePath: trimmed,
      };
      setStagedEntries((prev) => [...prev, entry]);
      setLocalPath("");
    } else if (manualSource === "wordpress") {
      if (!wpSelectedResourceId || !wpLogPath.trim()) return;

      const wpRes = wpResources.find((r) => r.id === wpSelectedResourceId);
      const siteName = wpRes?.name || "WordPress";
      const fileName = pathBasename(wpLogPath.trim(), "error.log");

      const entry: StagedEntry = {
        id: crypto.randomUUID(),
        label: `${siteName} — ${fileName}`,
        source: "wordpress",
        wpResourceId: wpSelectedResourceId,
        wpLogPath: wpLogPath.trim(),
        pollIntervalSec: parseInt(wpPollInterval, 10) || 5,
      };
      setStagedEntries((prev) => [...prev, entry]);
      setWpLogPath("");
    } else {
      const trimmedUrl = apiUrl.trim();
      if (!trimmedUrl) return;

      const entry: StagedEntry = {
        id: crypto.randomUUID(),
        label: trimmedUrl,
        source: "api",
        url: trimmedUrl,
        authType: apiAuthType === "none" ? undefined : apiAuthType,
        headerName:
          apiAuthType === "api_key" ? apiHeaderName.trim() || undefined : undefined,
        pollIntervalSec: parseInt(apiPollInterval, 10) || 30,
      };

      // Attach credential data for later storage
      if (apiAuthType === "api_key" && apiKey.trim()) {
        entry._credential = {
          authType: "api_key",
          headerName: apiHeaderName.trim() || "Authorization",
          apiKey: apiKey.trim(),
        };
      } else if (apiAuthType === "basic" && (apiUsername.trim() || apiPassword.trim())) {
        entry._credential = {
          authType: "basic",
          username: apiUsername.trim(),
          password: apiPassword.trim(),
        };
      }

      setStagedEntries((prev) => [...prev, entry]);
      setApiUrl("");
      setApiAuthType("none");
      setApiHeaderName("");
      setApiKey("");
      setApiUsername("");
      setApiPassword("");
      setApiPollInterval("30");
      setApiTestResult(null);
    }
  }, [
    manualSource,
    localPath,
    apiUrl,
    apiAuthType,
    apiHeaderName,
    apiKey,
    apiUsername,
    apiPassword,
    apiPollInterval,
    wpSelectedResourceId,
    wpLogPath,
    wpPollInterval,
    wpResources,
  ]);

  // ── API test ─────────────────────────────────────────────────────

  const handleApiTest = useCallback(async () => {
    const trimmedUrl = apiUrl.trim();
    if (!trimmedUrl) return;

    setApiTesting(true);
    setApiTestResult(null);

    try {
      const response = await fetch(trimmedUrl, {
        method: "GET",
        headers: (() => {
          const h: Record<string, string> = {};
          if (apiAuthType === "api_key" && apiKey.trim()) {
            h[apiHeaderName.trim() || "Authorization"] = apiKey.trim();
          } else if (apiAuthType === "basic" && apiUsername.trim()) {
            h["Authorization"] = `Basic ${btoa(`${apiUsername.trim()}:${apiPassword}`)}`;
          }
          return h;
        })(),
      });

      const text = await response.text();
      const status = `${response.status} ${response.statusText}`;
      const preview = text.length > 2000 ? text.slice(0, 2000) + "\n...(truncated)" : text;

      // Try to pretty-print JSON
      try {
        const parsed = JSON.parse(text);
        setApiTestResult(`${status}\n\n${JSON.stringify(parsed, null, 2).slice(0, 2000)}`);
      } catch {
        setApiTestResult(`${status}\n\n${preview}`);
      }
    } catch (err) {
      setApiTestResult(`Error: ${String(err)}`);
    } finally {
      setApiTesting(false);
    }
  }, [apiUrl, apiAuthType, apiHeaderName, apiKey, apiUsername, apiPassword]);

  // ── Remove staged entry ────────────────────────────────────────────

  const removeStagedEntry = useCallback((id: string) => {
    setStagedEntries((prev) => prev.filter((e) => e.id !== id));
  }, []);

  // ── Submit ─────────────────────────────────────────────────────────

  const totalToAdd = selectedPaths.size + stagedEntries.length;

  const handleSubmit = useCallback(async () => {
    if (totalToAdd === 0) return;
    setSubmitting(true);
    setError(null);

    try {
      // 1. Build entries from selected discovered paths
      const discoveredEntries: LogEntry[] = Array.from(selectedPaths).map((path) => ({
        id: crypto.randomUUID(),
        label: pathBasename(path, path),
        source: "local" as const,
        filePath: path,
      }));

      // 2. Store credentials for API entries with auth
      for (const entry of stagedEntries) {
        if (entry._credential) {
          const credKey = `logs:${resourceId}:${entry.id}`;
          if (entry._credential.authType === "api_key") {
            await hostInvoke("cmd_store_db_credential", {
              key: credKey,
              provider: "logs",
              authType: "api_key",
              label: entry.label,
              endpoint: entry.url || "",
              secret: entry._credential.apiKey || "",
            });
          } else if (entry._credential.authType === "basic") {
            await hostInvoke("cmd_store_db_credential", {
              key: credKey,
              provider: "logs",
              authType: "basic",
              label: entry.label,
              endpoint: entry.url || "",
              secret: JSON.stringify({
                username: entry._credential.username,
                password: entry._credential.password,
              }),
            });
          }
        }
      }

      // 3. Strip _credential from staged entries
      const cleanedStaged: LogEntry[] = stagedEntries.map(
        ({ _credential: _, ...rest }) => rest,
      );

      // 4. Combine all new entries
      const newEntries = [...discoveredEntries, ...cleanedStaged];

      // 5. Update resource configJson
      const allEntries = [...existingEntries, ...newEntries];
      await hostInvoke("cmd_update_resource", {
        id: resourceId,
        params: {
          configJson: JSON.stringify({ entries: allEntries }),
        },
      });

      // 6. Emit event

      // 7. Notify parent and close
      onEntriesAdded(newEntries);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  }, [
    totalToAdd,
    selectedPaths,
    stagedEntries,
    existingEntries,
    resourceId,
    onEntriesAdded,
    onClose,
  ]);

  // ── Close handler ──────────────────────────────────────────────────

  const handleClose = useCallback(() => {
    if (submitting) return;
    onClose();
  }, [submitting, onClose]);

  // ── All discovered paths flattened ─────────────────────────────────

  const allDiscoveredPaths = discovered.flatMap((source) =>
    source.paths.map((path) => ({ path, label: source.label })),
  );

  // ── Render ─────────────────────────────────────────────────────────

  return (
    <Modal open={open} onClose={handleClose} size="xl">
      <div className="modal-add-log-entry">
        <Modal.Header>{wpOnly ? "Add WordPress Log Entries" : "Add Log Entries"}</Modal.Header>

        <Modal.Body className="modal-add-log-entry__body h-[60vh] min-h-[400px] overflow-hidden">
          {wpOnly && wpResourceName && (
            <div className="modal-add-log-entry__wp-context flex items-center gap-2 mb-3 rounded-lg border border-border/40 bg-muted/20 px-3 py-2">
              <Unplug size={14} className="modal-add-log-entry__wp-context-icon shrink-0 opacity-70" />
              <div className="modal-add-log-entry__wp-context-info flex-1 flex items-center gap-1.5 min-w-0">
                <span className="modal-add-log-entry__wp-context-name font-medium truncate">{wpResourceName}</span>
                {wpSiteUrl && (
                  <span className="modal-add-log-entry__wp-context-url truncate opacity-70">{wpSiteUrl}</span>
                )}
              </div>
              {wpProjectName && (
                <div className="modal-add-log-entry__wp-context-project flex items-center gap-1 shrink-0 opacity-70">
                  <GalleryVerticalEnd size={12} className="modal-add-log-entry__wp-context-project-icon" />
                  <span className="modal-add-log-entry__wp-context-project-name truncate max-w-[120px]">{wpProjectName}</span>
                </div>
              )}
            </div>
          )}
          <div className="modal-add-log-entry__layout flex gap-4 h-full">
            {/* ── Left column: form fields (40%) ───────────────────── */}
            <div className="modal-add-log-entry__left w-[40%] shrink-0 space-y-3 overflow-y-auto pb-14">
              {/* Source toggle */}
              <Tabs
                value={manualSource}
                onValueChange={(v) => setManualSource(v as "local" | "api" | "wordpress")}
              >
                {!wpOnly && (
                  <TabsList className="modal-add-log-entry__source-tabs" style={{ height: 'var(--toolbar-height)' }}>
                    <TabsTrigger
                      value="local"
                      className="modal-add-log-entry__source-tab px-3 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none"
                    >
                      Local File
                    </TabsTrigger>
                    <TabsTrigger
                      value="api"
                      className="modal-add-log-entry__source-tab px-3 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none"
                    >
                      API Endpoint
                    </TabsTrigger>
                    <TabsTrigger
                      value="wordpress"
                      className="modal-add-log-entry__source-tab px-3 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none"
                    >
                      WordPress
                    </TabsTrigger>
                  </TabsList>
                )}

                <TabsContent value="local" className="modal-add-log-entry__tab-local mt-3 space-y-2">
                  <div className="modal-add-log-entry__local-path space-y-1">
                    <Label size="sm">File Path</Label>
                    <FilePathInput
                      size="sm"
                      value={localPath}
                      onChange={setLocalPath}
                      onBrowse={async () => {
                        const selected = await hostDialogOpen({
                          multiple: false,
                          title: "Select log file",
                          filters: [
                            { name: "Log files", extensions: ["log", "txt", "out"] },
                            { name: "All files", extensions: ["*"] },
                          ],
                        });
                        return typeof selected === "string" ? selected : null;
                      }}
                      placeholder="Path to log file"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddManualEntry}
                    disabled={!localPath.trim()}
                    className="modal-add-log-entry__add-btn"
                  >
                    <Plus size={13} />
                    Add to list
                  </Button>
                </TabsContent>

                <TabsContent value="api" className="modal-add-log-entry__tab-api mt-3 space-y-2">
                  <div className="modal-add-log-entry__api-url space-y-1">
                    <Label size="sm">URL</Label>
                    <Input
                      size="sm"
                      value={apiUrl}
                      onChange={(e) => setApiUrl(e.target.value)}
                      placeholder="https://api.example.com/logs"
                    />
                  </div>

                  <div className="modal-add-log-entry__api-auth space-y-1">
                    <Label size="sm">Authentication</Label>
                    <Select value={apiAuthType} onValueChange={setApiAuthType}>
                      <SelectTrigger size="sm" className="modal-add-log-entry__api-auth-trigger w-full">
                        <SelectValue placeholder="Auth type" />
                      </SelectTrigger>
                      <SelectContent size="sm">
                        <SelectItem value="none">None</SelectItem>
                        <SelectItem value="api_key">API Key</SelectItem>
                        <SelectItem value="basic">Basic Auth</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {apiAuthType === "api_key" && (
                    <div className="modal-add-log-entry__api-key-fields space-y-2">
                      <div className="modal-add-log-entry__api-header space-y-1">
                        <Label size="sm">Header Name</Label>
                        <Input
                          size="sm"
                          value={apiHeaderName}
                          onChange={(e) => setApiHeaderName(e.target.value)}
                          placeholder="Authorization"
                        />
                      </div>
                      <div className="modal-add-log-entry__api-key space-y-1">
                        <Label size="sm">API Key</Label>
                        <Input
                          size="sm"
                          type="password"
                          value={apiKey}
                          onChange={(e) => setApiKey(e.target.value)}
                          placeholder="Enter API key"
                        />
                      </div>
                    </div>
                  )}

                  {apiAuthType === "basic" && (
                    <div className="modal-add-log-entry__basic-fields space-y-2">
                      <div className="modal-add-log-entry__basic-user space-y-1">
                        <Label size="sm">Username</Label>
                        <Input
                          size="sm"
                          value={apiUsername}
                          onChange={(e) => setApiUsername(e.target.value)}
                          placeholder="Username"
                        />
                      </div>
                      <div className="modal-add-log-entry__basic-pass space-y-1">
                        <Label size="sm">Password</Label>
                        <Input
                          size="sm"
                          type="password"
                          value={apiPassword}
                          onChange={(e) => setApiPassword(e.target.value)}
                          placeholder="Password"
                        />
                      </div>
                    </div>
                  )}

                  <div className="modal-add-log-entry__api-poll space-y-1">
                    <Label size="sm">Poll Interval (seconds)</Label>
                    <Input
                      size="sm"
                      value={apiPollInterval}
                      onChange={(e) => setApiPollInterval(e.target.value)}
                      placeholder="30"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddManualEntry}
                    disabled={!apiUrl.trim()}
                    className="modal-add-log-entry__add-btn"
                  >
                    <Plus size={13} />
                    Add to list
                  </Button>
                </TabsContent>

                <TabsContent value="wordpress" className={`modal-add-log-entry__tab-wp ${wpOnly ? "mt-0" : "mt-3"} space-y-2`}>
                  {!wpOnly && (
                    <div className="modal-add-log-entry__wp-site space-y-1">
                      <Label size="sm">WordPress Site</Label>
                      {wpLoadingResources ? (
                        <div className="modal-add-log-entry__wp-loading flex items-center gap-2 py-1 opacity-70">
                          <Loader2 size={13} className="animate-spin" />
                          <span>Loading sites...</span>
                        </div>
                      ) : wpResources.length === 0 ? (
                        <div className="modal-add-log-entry__wp-no-sites py-1 opacity-70">
                          No WordPress resources in this project
                        </div>
                      ) : (
                        <Select value={wpSelectedResourceId} onValueChange={setWpSelectedResourceId}>
                          <SelectTrigger size="sm" className="modal-add-log-entry__wp-site-trigger w-full">
                            <SelectValue placeholder="Select a WordPress site" />
                          </SelectTrigger>
                          <SelectContent size="sm">
                            {wpResources.map((r) => (
                              <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  )}

                  <div className="modal-add-log-entry__wp-path space-y-1">
                    <Label size="sm">Log File Path</Label>
                    <Input
                      size="sm"
                      value={wpLogPath}
                      onChange={(e) => setWpLogPath(e.target.value)}
                      placeholder="/var/log/php_error.log"
                    />
                  </div>

                  <div className="modal-add-log-entry__wp-poll space-y-1">
                    <Label size="sm">Poll Interval (seconds)</Label>
                    <Input
                      size="sm"
                      value={wpPollInterval}
                      onChange={(e) => setWpPollInterval(e.target.value)}
                      placeholder="5"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddManualEntry}
                    disabled={!wpSelectedResourceId || !wpLogPath.trim()}
                    className="modal-add-log-entry__add-btn"
                  >
                    <Plus size={13} />
                    Add to list
                  </Button>
                </TabsContent>
              </Tabs>

              {/* ── Staged Entries List ────────────────────────────── */}
              {stagedEntries.length > 0 && (
                <div className="modal-add-log-entry__staged space-y-1 border-t border-border/40 pt-3">
                  <Label size="sm">Manual entries to add</Label>
                  <div className="modal-add-log-entry__staged-list space-y-0.5">
                    {stagedEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="modal-add-log-entry__staged-row flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent/30"
                      >
                        <ScrollText size={12} className="modal-add-log-entry__staged-icon shrink-0 opacity-70" />
                        <span className="modal-add-log-entry__staged-label-text flex-1 min-w-0 truncate" title={entry.label}>
                          {entry.label}
                        </span>
                        <Badge
                          variant="secondary"
                          size="sm"
                          className="modal-add-log-entry__staged-badge"
                        >
                          {entry.source === "wordpress" ? "wp" : entry.source}
                        </Badge>
                        <button
                          type="button"
                          onClick={() => removeStagedEntry(entry.id)}
                          className="modal-add-log-entry__staged-remove shrink-0 flex items-center justify-center w-5 h-5 rounded hover:bg-destructive/10 cursor-pointer"
                          aria-label="Remove entry"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* ── Right column: detected logs / API test (60%) ────── */}
            <div className="modal-add-log-entry__right w-[60%] shrink-0 border-l border-border/40 pl-4 pr-4 space-y-3 overflow-y-auto pb-14">
              {manualSource === "wordpress" ? (
                /* ── WordPress Detected Paths ──────────────────── */
                <div className="modal-add-log-entry__wp-detection space-y-1.5">
                  <div className="modal-add-log-entry__wp-detection-header flex items-center justify-between">
                    <Label size="sm" className="!mb-0">
                      {wpDetecting ? "Detecting log paths..." : "Detected Log Paths"}
                    </Label>
                    {wpDetectedPaths.length > 0 && !wpDetecting && (
                      <button
                        type="button"
                        onClick={() => setWpShowAllPaths((v) => !v)}
                        className="modal-add-log-entry__wp-show-all-toggle opacity-70 hover:opacity-100 cursor-pointer"
                      >
                        {wpShowAllPaths ? "Show available only" : "Show all paths"}
                      </button>
                    )}
                  </div>

                  {!wpSelectedResourceId ? (
                    <div className="modal-add-log-entry__wp-no-selection flex flex-col items-center justify-center h-[120px] opacity-70 gap-1.5">
                      <Unplug size={18} className="opacity-70" />
                      <span>Select a WordPress site to detect log paths</span>
                    </div>
                  ) : wpDetecting ? (
                    <div className="modal-add-log-entry__wp-detecting flex items-center gap-2 py-3 opacity-70">
                      <Loader2 size={13} className="animate-spin" />
                      <span>Detecting...</span>
                    </div>
                  ) : (() => {
                    const visiblePaths = wpShowAllPaths
                      ? wpDetectedPaths
                      : wpDetectedPaths.filter((d) => d.exists && d.readable);
                    return visiblePaths.length === 0 ? (
                    <div className="modal-add-log-entry__wp-no-paths py-3 opacity-70">
                      No log paths detected on this server
                    </div>
                  ) : (
                    <div className="modal-add-log-entry__wp-paths-list space-y-0.5">
                      {visiblePaths.map((dp) => (
                        <button
                          key={dp.path}
                          type="button"
                          onClick={() => setWpLogPath(dp.path)}
                          className={`modal-add-log-entry__wp-path-row flex items-center gap-2 w-full rounded-md px-2 py-1.5 cursor-pointer ${
                            wpLogPath === dp.path
                              ? "bg-primary/10 border border-primary/30"
                              : "hover:bg-accent/30"
                          }`}
                        >
                          {dp.exists && dp.readable ? (
                            <CircleCheck size={12} className="shrink-0 text-emerald-500" />
                          ) : (
                            <FileWarning size={12} className="shrink-0 text-yellow-500" />
                          )}
                          <div className="modal-add-log-entry__wp-path-info flex-1 min-w-0 text-left">
                            <div className="modal-add-log-entry__wp-path-text truncate" title={dp.path}>
                              {dp.path}
                            </div>
                            <div className="modal-add-log-entry__wp-path-meta flex items-center gap-1.5 opacity-70">
                              <span className="modal-add-log-entry__wp-path-source">
                                {dp.source}
                                {!dp.exists && " — not found"}
                                {dp.exists && !dp.readable && " — not readable"}
                              </span>
                              {dp.sizeFormatted && (
                                <>
                                  <span>·</span>
                                  <span className="modal-add-log-entry__wp-path-size">{dp.sizeFormatted}</span>
                                </>
                              )}
                              {dp.modified && (
                                <>
                                  <span>·</span>
                                  <span className="modal-add-log-entry__wp-path-modified">{dp.modified}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  );
                  })()}
                </div>
              ) : manualSource === "local" ? (
                /* ── Detected Logs ──────────────────────────────── */
                <div className="modal-add-log-entry__discovery space-y-1.5">
                  <Label size="sm">
                    {scanning ? "Scanning for log files..." : "Detected Logs"}
                  </Label>

                  {scanning ? (
                    <div className="modal-add-log-entry__discovery-loading flex items-center gap-2 py-3 opacity-70">
                      <Loader2 size={13} className="animate-spin" />
                      <span>Scanning...</span>
                    </div>
                  ) : allDiscoveredPaths.length === 0 ? (
                    <div className="modal-add-log-entry__discovery-empty py-3 opacity-70">
                      No log files detected
                    </div>
                  ) : (
                    <div className="modal-add-log-entry__discovery-list space-y-0.5 overflow-y-auto">
                      {allDiscoveredPaths.map(({ path }) => {
                        const alreadyAdded = existingPaths.has(path);
                        const checked = selectedPaths.has(path);

                        return (
                          <div
                            key={path}
                            className={`modal-add-log-entry__discovery-row flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent/30 ${alreadyAdded ? "" : "cursor-pointer"}`}
                            onClick={() => { if (!alreadyAdded) togglePath(path); }}
                          >
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); togglePath(path); }}
                              disabled={alreadyAdded}
                              className={`modal-add-log-entry__discovery-check w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                                checked
                                  ? "bg-primary border-primary text-primary-foreground"
                                  : "border-border"
                              } ${alreadyAdded ? "opacity-70 cursor-default" : "cursor-pointer"}`}
                            >
                              {checked && <Check size={9} />}
                            </button>
                            <ScrollText size={12} className="modal-add-log-entry__discovery-icon shrink-0 opacity-70" />
                            <span className="modal-add-log-entry__discovery-path-text flex-1 min-w-0 truncate" title={path}>
                              {path}
                            </span>
                            {alreadyAdded && (
                              <span className="modal-add-log-entry__discovery-added-label opacity-70 shrink-0">
                                added
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                /* ── API Test Console ───────────────────────────── */
                <div className="modal-add-log-entry__api-test space-y-1.5">
                  <div className="modal-add-log-entry__api-test-header flex items-center justify-between">
                    <Label size="sm" className="!mb-0">API Test Console</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleApiTest}
                      disabled={!apiUrl.trim() || apiTesting}
                      className="modal-add-log-entry__api-test-btn px-2"
                    >
                      {apiTesting ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Play size={11} />
                      )}
                      Test
                    </Button>
                  </div>

                  <div className="modal-add-log-entry__api-test-output rounded-md border border-border/40 bg-muted/20 min-h-[120px] overflow-y-auto p-2">
                    {apiTestResult ? (
                      <pre className="modal-add-log-entry__api-test-result whitespace-pre-wrap break-all opacity-70">
                        {apiTestResult}
                      </pre>
                    ) : (
                      <div className="modal-add-log-entry__api-test-placeholder flex items-center justify-center h-[120px] opacity-70">
                        <div className="modal-add-log-entry__api-test-empty flex flex-col items-center gap-1.5">
                          <Globe size={18} className="opacity-70" />
                          <span>Enter a URL and click Test</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ── Error ─────────────────────────────────────────────── */}
          {error && (
            <p className="modal-add-log-entry__error mt-3 rounded-md bg-destructive/10 px-3 py-2 text-destructive">
              {error}
            </p>
          )}
        </Modal.Body>

        <Modal.Footer className="modal-add-log-entry__footer">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            disabled={submitting}
            className="modal-add-log-entry__cancel-btn flex-1"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={totalToAdd === 0 || submitting}
            className="modal-add-log-entry__submit-btn flex-1"
          >
            {submitting ? (
              <Loader2 size={14} className="animate-spin" />
            ) : null}
            {submitting
              ? "Adding..."
              : `Add ${totalToAdd} ${totalToAdd === 1 ? "entry" : "entries"}`}
          </Button>
        </Modal.Footer>
      </div>
    </Modal>
  );
}
