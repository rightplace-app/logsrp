import { useState } from "react";
import { Button, Input, Modal } from "@rightplace/ui";

/** Asks for the name of a saved search. */
export function SearchNameModal({
  title,
  initialName,
  onSave,
  onClose,
}: {
  title: string;
  initialName: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const save = () => {
    if (name.trim()) onSave(name.trim().slice(0, 80));
  };
  return (
    <Modal open onClose={onClose} size="sm" aria-label={title} className="modal-search-name">
      <Modal.Header>{title}</Modal.Header>
      <Modal.Body>
        <Input
          autoFocus
          value={name}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) save();
          }}
          placeholder="Name"
          aria-label="Name"
          className="modal-search-name__input"
        />
      </Modal.Body>
      <Modal.Footer className="modal-search-name__footer flex gap-2">
        <Button variant="outline" size="lg" className="flex-1" onClick={onClose}>Cancel</Button>
        <Button size="lg" className="flex-1" disabled={!name.trim()} onClick={save}>Save</Button>
      </Modal.Footer>
    </Modal>
  );
}
