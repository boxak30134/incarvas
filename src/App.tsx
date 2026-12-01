import React, { useEffect, useState } from 'react';
import { AiPromptPanel } from './components/AiPromptPanel';
import { ImportProjectModal } from './components/ImportProjectModal';
import { SettingsModal } from './components/SettingsModal';
import { SlideCanvas } from './components/SlideCanvas';
import { SlideList } from './components/SlideList';
import { SlideshowModal } from './components/SlideshowModal';
import { TopToolbar } from './components/TopToolbar';
import { useDeckStore } from './store/useDeckStore';

export const App: React.FC = () => {
  const hydrate = useDeckStore((s) => s.hydrate);
  const undo = useDeckStore((s) => s.undo);
  const redo = useDeckStore((s) => s.redo);
  const copySelectedElements = useDeckStore((s) => s.copySelectedElements);
  const pasteClipboardElements = useDeckStore((s) => s.pasteClipboardElements);
  const duplicateSelectedElements = useDeckStore(
    (s) => s.duplicateSelectedElements,
  );

  const [showAiPanel, setShowAiPanel] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'ai' | 'drive'>('ai');
  const [importOpen, setImportOpen] = useState(false);
  const [slideshowOpen, setSlideshowOpen] = useState(false);
  const [slideshowStartIdx, setSlideshowStartIdx] = useState(0);

  const startSlideshowFromCurrent = () => {
    const { deck, activeSlideId } = useDeckStore.getState();
    const idx = Math.max(
      0,
      deck.slides.findIndex((s) => s.id === activeSlideId),
    );
    setSlideshowStartIdx(idx);
    setSlideshowOpen(true);
  };

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (useDeckStore.getState().selectedElementIds.length > 0) {
          e.preventDefault();
          copySelectedElements();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (useDeckStore.getState().clipboardElements.length > 0) {
          e.preventDefault();
          pasteClipboardElements();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        if (useDeckStore.getState().selectedElementIds.length > 0) {
          e.preventDefault();
          duplicateSelectedElements();
        }
      } else if (e.key === 'F5' && !slideshowOpen) {
        e.preventDefault();
        if (e.shiftKey) {
          startSlideshowFromCurrent();
        } else {
          setSlideshowStartIdx(0);
          setSlideshowOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    undo,
    redo,
    copySelectedElements,
    pasteClipboardElements,
    duplicateSelectedElements,
    slideshowOpen,
  ]);

  const openSettings = (tab: 'ai' | 'drive' = 'ai') => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-slate-100">
      <TopToolbar
        showAiPanel={showAiPanel}
        onToggleAiPanel={() => setShowAiPanel((prev) => !prev)}
        onOpenSettings={openSettings}
        onOpenImport={() => setImportOpen(true)}
        onStartSlideshow={startSlideshowFromCurrent}
      />

      <main className="flex min-h-0 flex-1 overflow-hidden">
        <SlideList />
        <SlideCanvas />
        {showAiPanel && <AiPromptPanel onOpenSettings={openSettings} />}
      </main>

      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
      />
      <ImportProjectModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
      />
      <SlideshowModal
        isOpen={slideshowOpen}
        startIndex={slideshowStartIdx}
        onClose={() => setSlideshowOpen(false)}
      />
    </div>
  );
};

export default App;
