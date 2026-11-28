import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Cloud,
  FileUp,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Loader2,
  X,
} from 'lucide-react';
import {
  connectGoogleDrive,
  downloadDrivePresentationDeck,
  getStoredDriveToken,
  listDriveImportableFiles,
  pickDrivePresentationWithPicker,
  type DriveFileSummary,
} from '../services/driveService';
import { parseDeckFromFile } from '../services/pptxImportService';
import { useDeckStore } from '../store/useDeckStore';

interface ImportProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface LocalDiscoveredFile {
  id: string;
  name: string;
  relativePath: string;
  size: number;
  file: File;
}

interface DirectoryHandleLike {
  name: string;
  values: () => AsyncIterable<{
    kind: 'file' | 'directory';
    name: string;
    getFile?: () => Promise<File>;
    values?: DirectoryHandleLike['values'];
  }>;
}

function isSupportedPresentationFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith('.pptx') || lower.endsWith('.json');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ImportProjectModal: React.FC<ImportProjectModalProps> = ({
  isOpen,
  onClose,
}) => {
  const replaceDeck = useDeckStore((s) => s.replaceDeck);

  const [tab, setTab] = useState<'local' | 'drive'>('local');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [localFiles, setLocalFiles] = useState<LocalDiscoveredFile[]>([]);
  const [folderLabel, setFolderLabel] = useState('');

  const [driveToken, setDriveToken] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFileSummary[]>([]);

  const singleFileRef = useRef<HTMLInputElement | null>(null);
  const folderFallbackRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    void (async () => {
      const tok = await getStoredDriveToken();
      setDriveToken(tok);
      if (tok) {
        try {
          const files = await listDriveImportableFiles(tok);
          setDriveFiles(files);
        } catch {
          // Token may need reconnect on user action
        }
      }
    })();
  }, [isOpen]);

  useEffect(() => {
    if (folderFallbackRef.current) {
      folderFallbackRef.current.setAttribute('webkitdirectory', '');
      folderFallbackRef.current.setAttribute('directory', '');
    }
  }, [isOpen, tab]);

  if (!isOpen) return null;

  const importLocalFile = async (file: File) => {
    setBusy(true);
    setErrorMsg('');
    try {
      const importedDeck = await parseDeckFromFile(file);
      replaceDeck(importedDeck);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '파일을 불러오지 못했습니다.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSingleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void importLocalFile(file);
  };

  const handlePickLocalDirectory = async () => {
    setErrorMsg('');
    const pickerFn = (
      window as unknown as {
        showDirectoryPicker?: () => Promise<DirectoryHandleLike>;
      }
    ).showDirectoryPicker;

    if (typeof pickerFn === 'function') {
      try {
        setBusy(true);
        const dirHandle = await pickerFn();
        const found: LocalDiscoveredFile[] = [];

        const scanDir = async (
          handle: DirectoryHandleLike,
          prefix: string,
          depth: number,
        ) => {
          for await (const entry of handle.values()) {
            if (entry.kind === 'file' && entry.getFile) {
              if (isSupportedPresentationFile(entry.name)) {
                const file = await entry.getFile();
                found.push({
                  id: `${prefix}${entry.name}-${file.lastModified}`,
                  name: entry.name,
                  relativePath: prefix ? `${prefix}${entry.name}` : entry.name,
                  size: file.size,
                  file,
                });
              }
            } else if (
              entry.kind === 'directory' &&
              depth < 1 &&
              entry.values &&
              !entry.name.startsWith('.') &&
              entry.name !== 'node_modules'
            ) {
              await scanDir(
                entry as unknown as DirectoryHandleLike,
                `${prefix}${entry.name}/`,
                depth + 1,
              );
            }
          }
        };

        await scanDir(dirHandle, '', 0);
        setFolderLabel(dirHandle.name);
        setLocalFiles(found);
        if (found.length === 0) {
          setErrorMsg(
            `선택한 폴더(${dirHandle.name})에서 .pptx 또는 .incarvas.json 파일을 찾지 못했습니다.`,
          );
        }
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : '로컬 디렉토리를 열지 못했습니다.',
          );
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    folderFallbackRef.current?.click();
  };

  const handleFolderFallbackChange = (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const matched: LocalDiscoveredFile[] = files
      .filter((f) => isSupportedPresentationFile(f.name))
      .map((f, idx) => ({
        id: `${f.name}-${idx}-${f.lastModified}`,
        name: f.name,
        relativePath:
          (f as File & { webkitRelativePath?: string }).webkitRelativePath ||
          f.name,
        size: f.size,
        file: f,
      }));

    const firstRel = (files[0] as File & { webkitRelativePath?: string })
      .webkitRelativePath;
    const rootName = firstRel ? firstRel.split('/')[0] : '선택된 폴더';
    setFolderLabel(rootName);
    setLocalFiles(matched);
    if (matched.length === 0) {
      setErrorMsg(
        `선택한 폴더(${rootName})에서 .pptx 또는 .incarvas.json 파일을 찾지 못했습니다.`,
      );
    } else {
      setErrorMsg('');
    }
  };

  const handleDriveConnect = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const token = await connectGoogleDrive();
      setDriveToken(token);
      const files = await listDriveImportableFiles(token);
      setDriveFiles(files);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Google Drive 연결에 실패했습니다.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleOpenDrivePicker = async () => {
    if (!driveToken) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const picked = await pickDrivePresentationWithPicker(driveToken);
      if (!picked) {
        setBusy(false);
        return;
      }
      const importedDeck = await downloadDrivePresentationDeck(driveToken, picked);
      replaceDeck(importedDeck);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Google Drive에서 파일을 불러오지 못했습니다.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleImportDriveFolderFile = async (file: DriveFileSummary) => {
    if (!driveToken) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const importedDeck = await downloadDrivePresentationDeck(driveToken, file);
      replaceDeck(importedDeck);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Google Drive 파일 변환에 실패했습니다.',
      );
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      data-overlay="import-modal"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-5 w-5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">
              프로젝트 불러오기 (PPTX / InCarvas)
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex border-b border-slate-200 bg-slate-50 px-5 pt-2">
          <button
            type="button"
            onClick={() => {
              setTab('local');
              setErrorMsg('');
            }}
            className={`mr-4 border-b-2 pb-2 text-xs font-semibold ${
              tab === 'local'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <HardDrive className="h-3.5 w-3.5" />
              내 컴퓨터 (파일·디렉토리)
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('drive');
              setErrorMsg('');
            }}
            className={`border-b-2 pb-2 text-xs font-semibold ${
              tab === 'drive'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Cloud className="h-3.5 w-3.5" />
              Google Drive
            </span>
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {tab === 'local' ? (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => singleFileRef.current?.click()}
                  className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 font-semibold text-slate-800 hover:border-blue-400 hover:bg-blue-50 disabled:opacity-50"
                >
                  <FileUp className="h-4 w-4 text-blue-600" />
                  PPTX / JSON 파일 선택
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePickLocalDirectory()}
                  className="flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                >
                  <FolderSearch className="h-4 w-4 text-blue-600" />
                  로컬 폴더(디렉토리) 열기
                </button>
              </div>

              <input
                ref={singleFileRef}
                type="file"
                accept=".pptx,.json,.incarvas.json"
                onChange={handleSingleFileChange}
                className="hidden"
              />
              <input
                ref={folderFallbackRef}
                type="file"
                multiple
                onChange={handleFolderFallbackChange}
                className="hidden"
              />

              {localFiles.length > 0 && (
                <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                  <p className="font-semibold text-slate-700">
                    {folderLabel} 내 프레젠테이션 ({localFiles.length}개)
                  </p>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto">
                    {localFiles.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-800">
                            {item.relativePath}
                          </p>
                          <p className="text-[10px] text-slate-400">
                            {formatBytes(item.size)}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void importLocalFile(item.file)}
                          className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:bg-slate-300"
                        >
                          불러오기
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div>
                  <p className="font-semibold text-slate-900">
                    {driveToken
                      ? 'Google Drive 연결됨 (drive.file 최소 권한)'
                      : 'Google Drive 권한 연결 필요'}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {driveToken
                      ? '전체 Drive에서 PPTX·Google 프레젠테이션을 선택하거나 앱 폴더에서 바로 열 수 있습니다.'
                      : '버튼을 누르면 Google Drive 접근 허용 창이 열립니다.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDriveConnect()}
                  className="shrink-0 rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white hover:bg-blue-700 disabled:bg-slate-300"
                >
                  {driveToken ? '권한 재연결' : 'Google Drive 연결'}
                </button>
              </div>

              {driveToken && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleOpenDrivePicker()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                  >
                    <FolderSearch className="h-4 w-4 text-blue-600" />
                    Google Drive에서 PPTX / 슬라이드 파일 찾아보기
                  </button>

                  <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                    <p className="font-semibold text-slate-700">
                      앱 전용 폴더(InCarvas_Presentations) 파일 ({driveFiles.length})
                    </p>
                    {driveFiles.length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        앱 전용 폴더에 저장된 파일이 없습니다. 위 [찾아보기] 버튼으로 내 드라이브의 PPTX 파일을 선택해 보세요.
                      </p>
                    ) : (
                      <div className="max-h-48 space-y-1.5 overflow-y-auto">
                        {driveFiles.map((f) => (
                          <div
                            key={f.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-slate-800">
                                {f.name}
                              </p>
                              <p className="text-[10px] text-slate-400">
                                {new Date(f.modifiedTime).toLocaleString('ko-KR')}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleImportDriveFolderFile(f)}
                              className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-[11px] font-semibold text-blue-700 ring-1 ring-slate-200 hover:bg-blue-50 disabled:opacity-50"
                            >
                              불러오기
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {busy && (
            <div className="flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 font-medium text-blue-800">
              <Loader2 className="h-4 w-4 animate-spin" />
              프레젠테이션을 불러와 슬라이드로 변환하는 중입니다...
            </div>
          )}

          {errorMsg && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 font-medium text-rose-700">
              ⚠️ {errorMsg}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
