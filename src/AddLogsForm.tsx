import { useState, useCallback } from "react";
import { hostInvoke } from "@rightplace/applet-host-compat/host-invoke";
import {
  Button,
  Input,
  Label,
} from "@rightplace/ui";
import { Loader2, Check } from "lucide-react";
import { NameEnvironmentRow, type Environment } from "@/components/resource/NameEnvironmentRow";

interface AddLogsFormProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  onCreated: (info?: { id: string; resourceType: string; name: string }) => void;
  embedded?: boolean;
}

export default function AddLogsForm({
  open,
  onClose,
  projectId,
  onCreated,
  embedded,
}: AddLogsFormProps) {
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState<Environment>("none");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setName("");
    setSaving(false);
    setError(null);
  }, []);

  const handleClose = useCallback(() => {
    reset();
    onClose();
  }, [reset, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resourceName = name.trim() || "Log Group";
    setError(null);
    setSaving(true);

    try {
      const resource = await hostInvoke<{ id: string }>("cmd_create_resource", {
        params: {
          projectId,
          name: resourceName,
          resourceType: "logs",
          provider: "logs",
          environment,
          status: "active",
          configJson: JSON.stringify({ entries: [] }),
          origin: "core/add_logs",
        },
      });

      reset();
      onCreated({ id: resource.id, resourceType: "logs", name: resourceName });
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const formContent = (
    <form
      onSubmit={handleSubmit}
      className={
        embedded
          ? "comp-add-logs-form flex flex-1 flex-col"
          : "comp-add-logs-form flex h-[200px] flex-col"
      }
    >
      <div className="comp-add-logs-form__fields flex-1 overflow-y-auto px-5 py-5 space-y-4">
        <NameEnvironmentRow
          name={name}
          onNameChange={setName}
          environment={environment}
          onEnvironmentChange={setEnvironment}
          nameLabel="Log Group Name"
          namePlaceholder="My Logs"
          autoFocus
        />

        {error && (
          <p className="comp-add-logs-form__error rounded-md bg-destructive/10 px-3 py-2 text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="comp-add-logs-form__actions flex gap-2 px-5 py-4">
        <Button
          type="button"
          variant="outline"
          size="lg"
          onClick={handleClose}
          disabled={saving}
          className="flex-1"
        >
          Cancel
        </Button>
        <Button type="submit" size="lg" disabled={saving} className="flex-1">
          {saving ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Check size={14} />
          )}
          {saving ? "Creating..." : "Create"}
        </Button>
      </div>
    </form>
  );

  if (embedded) return formContent;
  return null;
}
