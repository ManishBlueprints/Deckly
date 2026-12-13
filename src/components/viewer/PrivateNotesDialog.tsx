import { useEffect, useState, useRef, useCallback, type ChangeEvent } from "react";
import { Check, Loader2, LockKeyhole, StickyNote } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";

interface PrivateNotesDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onRequireAuth: () => void;
  scope: "room" | "document";
  hasSession: boolean;
  initialNote?: string;
  isInitialLoading: boolean;
  isSaving: boolean;
  saveFailed: boolean;
  onBeginEdit: () => void;
  saveNote: (content: string, onSuccess: () => void, verifyAccount?: boolean) => void;
}

export function PrivateNotesDialog({
  isOpen, onClose, onRequireAuth, scope, hasSession, initialNote, isInitialLoading,
  isSaving, saveFailed, onBeginEdit, saveNote,
}: PrivateNotesDialogProps) {
  const [content, setContent] = useState("");
  const pendingSave = useRef<{
    timer: ReturnType<typeof setTimeout>;
    run: (verifyAccount?: boolean) => void;
  } | null>(null);
  const draft = useRef<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => () => {
    const pending = pendingSave.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingSave.current = null;
    pending.run(true);
  }, []);

  useEffect(() => {
    if (initialNote !== undefined && draft.current === null) {
      setContent(initialNote);
    }
  }, [initialNote]);

  const debouncedSave = useCallback(
    (newContent: string) => {
      if (!hasSession) return;

      if (pendingSave.current) clearTimeout(pendingSave.current.timer);
      const run = (verifyAccount?: boolean) => {
        saveNote(newContent, () => {
          if (draft.current === newContent) draft.current = null;
        }, verifyAccount);
      };
      const timer = setTimeout(() => {
        pendingSave.current = null;
        run();
      }, 1000);
      pendingSave.current = { timer, run };
    },
    [hasSession, saveNote],
  );

  const editing = useRef(false);
  useEffect(() => { editing.current = false; }, [isOpen]);

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    if (!hasSession) {
      onRequireAuth();
      return;
    }
    if (!editing.current) {
      editing.current = true;
      onBeginEdit();
    }
    const newContent = e.target.value;
    draft.current = newContent;
    setContent(newContent);
    debouncedSave(newContent);
  };

  const unsaved = content !== (initialNote ?? "");
  const status = isSaving ? "Saving…"
    : saveFailed ? "Couldn’t save your note"
    : unsaved ? "Waiting to save…"
    : content ? "Saved" : "Autosaves as you type";

  return (
    <Dialog open={isOpen} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent
        ref={dialog}
        size="sm"
        className="left-auto right-3 top-[max(0.75rem,env(safe-area-inset-top))] w-[calc(100%-1.5rem)] translate-x-0 translate-y-0 rounded-2xl"
        onOpenAutoFocus={event => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          const target = window.matchMedia?.("(pointer: fine)").matches ? noteInput.current ?? dialog.current : dialog.current;
          if (target) {
            event.preventDefault();
            target.focus();
          }
        }}
        onCloseAutoFocus={event => {
          if (opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus();
          }
        }}
      >
        <DialogHeader className="px-4 py-4 pr-16">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-ui-primary/10 text-ui-primary">
              <StickyNote size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-base">Private notes</DialogTitle>
              <DialogDescription className="mt-0.5 flex items-center gap-1.5 text-xs">
                <LockKeyhole size={12} aria-hidden="true" /> Only you can see these notes
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="px-4 py-4">
          {!hasSession ? (
            <div className="space-y-3">
              <p className="text-sm text-ui-muted">Sign in to save a private note for this {scope}.</p>
              <Button type="button" size="sm" onClick={onRequireAuth}>Sign in</Button>
            </div>
          ) : isInitialLoading ? (
            <p role="status" className="flex items-center gap-2 p-3 text-sm text-ui-muted">
              <Loader2 size={16} className="animate-spin" /> Loading note…
            </p>
          ) : (
            <>
              <textarea
                ref={noteInput}
                aria-label={`Private ${scope} note`}
                value={content}
                onChange={handleChange}
                placeholder="Write a private note…"
                className="min-h-32 w-full resize-y rounded-xl border border-ui-border bg-ui-surface px-3 py-2.5 text-base leading-relaxed text-ui-text outline-none placeholder:text-ui-muted focus-visible:ring-2 focus-visible:ring-ui-focus sm:text-sm"
              />
              <div className="mt-2 flex min-h-8 items-center justify-between gap-3">
                <p role="status" className="flex items-center gap-1.5 text-xs text-ui-muted">
                  {isSaving && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
                  {status === "Saved" && <Check size={14} className="text-ui-primary" aria-hidden="true" />}
                  {status}
                </p>
                {saveFailed && (
                  <Button type="button" variant="secondary" size="sm" onClick={() => debouncedSave(content)}>Retry</Button>
                )}
              </div>
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
