export type PdfDragDropDeps = {
    onFileDropped: (pathOrUrl: string, fileName?: string) => Promise<void> | void;
    container?: HTMLElement | null;
};

function isPdfFile(file: { name?: string; type?: string; path?: string }): boolean {
    const name = file.name || file.path || '';
    if (name.toLowerCase().endsWith('.pdf')) return true;
    if (file.type === 'application/pdf') return true;
    return false;
}

export function bindPdfDragDrop(deps: PdfDragDropDeps): () => void {
    const targetEl = deps.container ?? (typeof document !== 'undefined' ? document.body : null);
    if (!targetEl) return () => {};

    const handleDragOver = (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) {
            e.dataTransfer.dropEffect = 'copy';
        }
        targetEl.classList.add('pdf-drag-target-active');
    };

    const handleDragEnter = (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        targetEl.classList.add('pdf-drag-target-active');
    };

    const handleDragLeave = (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.relatedTarget === null || !targetEl.contains(e.relatedTarget as Node)) {
            targetEl.classList.remove('pdf-drag-target-active');
        }
    };

    const handleDrop = (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        targetEl.classList.remove('pdf-drag-target-active');

        const files = Array.from(e.dataTransfer?.files ?? []);
        const pdfFile = files.find(isPdfFile);
        if (!pdfFile) return;

        const filePath = (pdfFile as any).path;
        if (typeof filePath === 'string' && filePath.length > 0) {
            void deps.onFileDropped(filePath, pdfFile.name);
            return;
        }

        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            const url = URL.createObjectURL(pdfFile);
            void deps.onFileDropped(url, pdfFile.name);
        }
    };

    targetEl.addEventListener('dragover', handleDragOver as EventListener);
    targetEl.addEventListener('dragenter', handleDragEnter as EventListener);
    targetEl.addEventListener('dragleave', handleDragLeave as EventListener);
    targetEl.addEventListener('drop', handleDrop as EventListener);

    // Prevent default browser drag-drop navigation across window as a safety net
    const preventWindowDefault = (e: DragEvent) => {
        e.preventDefault();
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('dragover', preventWindowDefault);
        window.addEventListener('drop', preventWindowDefault);
    }

    let tauriUnlisten: (() => void) | null = null;
    if (
        typeof window !== 'undefined' &&
        ((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__)
    ) {
        void import('@tauri-apps/api/webviewWindow')
            .then(({ getCurrentWebviewWindow }) => {
                const currentWin = getCurrentWebviewWindow();
                return currentWin.onDragDropEvent((event) => {
                    const payload = event.payload;
                    if (payload.type === 'enter' || payload.type === 'over') {
                        targetEl.classList.add('pdf-drag-target-active');
                    } else if (payload.type === 'leave') {
                        targetEl.classList.remove('pdf-drag-target-active');
                    } else if (payload.type === 'drop') {
                        targetEl.classList.remove('pdf-drag-target-active');
                        const paths = payload.paths ?? [];
                        const pdfPath =
                            paths.find((p: string) => p.toLowerCase().endsWith('.pdf')) ??
                            (paths.length === 1 ? paths[0] : null);
                        if (pdfPath) {
                            const fileName = pdfPath.split(/[/\\]/).pop();
                            void deps.onFileDropped(pdfPath, fileName);
                        }
                    }
                });
            })
            .then((unlisten) => {
                tauriUnlisten = unlisten;
            })
            .catch(() => {
                // Ignore if Tauri API not running in this environment
            });
    }

    return () => {
        targetEl.removeEventListener('dragover', handleDragOver as EventListener);
        targetEl.removeEventListener('dragenter', handleDragEnter as EventListener);
        targetEl.removeEventListener('dragleave', handleDragLeave as EventListener);
        targetEl.removeEventListener('drop', handleDrop as EventListener);
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('dragover', preventWindowDefault);
            window.removeEventListener('drop', preventWindowDefault);
        }
        if (tauriUnlisten) {
            tauriUnlisten();
        }
    };
}
