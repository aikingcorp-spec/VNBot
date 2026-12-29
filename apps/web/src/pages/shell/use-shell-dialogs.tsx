import type { BotSection, SpaceBot, SpaceGroup } from "@rakazo/contracts";
import type { ComponentProps } from "react";
import { Suspense, useState } from "react";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import type { KeyboardShortcutsDialog as KeyboardShortcutsDialogType } from "./keyboard-shortcuts-dialog";

const KeyboardShortcutsDialog = lazyComponent(() =>
  import("./keyboard-shortcuts-dialog").then((module) => module.KeyboardShortcutsDialog),
);

type ChatTarget = { kind: "bot"; chat: SpaceBot } | { kind: "group"; chat: SpaceGroup };
type NewSectionTarget = ChatTarget | { kind: "empty" };
type SectionTarget = { section: BotSection; spaceId: string };

export function KeyboardShortcuts(props: ComponentProps<typeof KeyboardShortcutsDialogType>) {
  return props.open ? (
    <ErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <KeyboardShortcutsDialog {...props} />
      </Suspense>
    </ErrorBoundary>
  ) : null;
}

/** Which of the shell's dialogs and menus are open, and on what. */
export function useShellDialogs() {
  const [deleteTarget, setDeleteTarget] = useState<SpaceBot | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<SpaceGroup | null>(null);
  const [shareTarget, setShareTarget] = useState<SpaceBot | null>(null);
  const [clearTarget, setClearTarget] = useState<ChatTarget | null>(null);
  const [newSectionTarget, setNewSectionTarget] = useState<NewSectionTarget | null>(null);
  const [renameSectionTarget, setRenameSectionTarget] = useState<SectionTarget | null>(null);
  const [deleteSectionTarget, setDeleteSectionTarget] = useState<SectionTarget | null>(null);
  const [newSpaceOpen, setNewSpaceOpen] = useState<boolean | { spaceId: string }>(false);
  const [createBotOpen, setCreateBotOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  return {
    deleteTarget,
    setDeleteTarget,
    deleteGroupTarget,
    setDeleteGroupTarget,
    shareTarget,
    setShareTarget,
    clearTarget,
    setClearTarget,
    newSectionTarget,
    setNewSectionTarget,
    renameSectionTarget,
    setRenameSectionTarget,
    deleteSectionTarget,
    setDeleteSectionTarget,
    newSpaceOpen,
    setNewSpaceOpen,
    createBotOpen,
    setCreateBotOpen,
    commandPaletteOpen,
    setCommandPaletteOpen,
  };
}

export type ShellDialogsState = ReturnType<typeof useShellDialogs>;

export function hasOpenShellDialog(dialogs: ShellDialogsState, routineDeleteOpen: boolean) {
  return Boolean(
    dialogs.deleteTarget ||
      dialogs.deleteGroupTarget ||
      dialogs.shareTarget ||
      dialogs.clearTarget ||
      dialogs.newSectionTarget ||
      dialogs.renameSectionTarget ||
      dialogs.deleteSectionTarget ||
      dialogs.newSpaceOpen ||
      dialogs.createBotOpen ||
      dialogs.commandPaletteOpen ||
      routineDeleteOpen,
  );
}
